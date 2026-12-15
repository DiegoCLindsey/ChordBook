/**
 * Mezclador: la rejilla de cada canción, lo que se oye y si el navegador puede capturar una pestaña.
 * Sin DOM: lo usan la ventana del mezclador (mixer-page.js), la app y las pruebas.
 *
 * Rejilla (se guarda con la canción, en song.mix): fc son los cortes de frecuencia en Hz (de grave
 * a agudo), pc los de posición (-1 izquierda … 1 derecha) y tags las etiquetas que ha puesto el
 * usuario: { name, cells } con los números de sus casillas. Las casillas van por filas desde los
 * graves y, en cada fila, de izquierda a derecha: fila r, columna c → r * columnas + c.
 *
 * Mezcla (en la ventana): la rejilla más sel, las casillas que suenan (true/false por casilla).
 * Sin ninguna marcada suena todo.
 */
export const FMIN = 30, FMAX = 16000, MAXCUTS = 6, MAXTAGS = 24, NAMELEN = 40;
export const FSEP = 2 ** (1 / 3); // dos cortes de frecuencia, a 1/3 de octava como poco
export const PSEP = 0.12; // y dos de posición, a esto
export const FLIM = [40, 14000], PLIM = 0.92;

export const newMix = () => ({ fc: [180, 5000], pc: [-0.3, 0.3], tags: [], sel: new Array(9).fill(false) });

export const rowsOf = (m) => m.fc.length + 1;
export const colsOf = (m) => m.pc.length + 1;
export const cellCount = (m) => rowsOf(m) * colsOf(m);
export const rowSpan = (m, r) => [r ? m.fc[r - 1] : FMIN, r < m.fc.length ? m.fc[r] : FMAX];
export const colSpan = (m, c) => [c ? m.pc[c - 1] : -1, c < m.pc.length ? m.pc[c] : 1];

const cutsOk = (cuts, lo, hi, sep, ratio) => Array.isArray(cuts) && cuts.length <= MAXCUTS
  && cuts.every((v, i) => Number.isFinite(v) && v >= lo && v <= hi && (!i || (ratio ? v / cuts[i - 1] : v - cuts[i - 1]) >= sep - 1e-9));

/** La rejilla guardada, validada: { fc, pc, tags }, o null si no vale. */
export function parseSaved(x) {
  if (!x || !cutsOk(x.fc, FLIM[0], FLIM[1], FSEP, true) || !cutsOk(x.pc, -PLIM, PLIM, PSEP, false)) return null;
  const n = (x.fc.length + 1) * (x.pc.length + 1);
  const tags = (Array.isArray(x.tags) ? x.tags : []).flatMap((t) => {
    const name = String(t?.name ?? '').trim().slice(0, NAMELEN);
    const cells = [...new Set((Array.isArray(t?.cells) ? t.cells : []).filter((i) => Number.isInteger(i) && i >= 0 && i < n))].sort((a, b) => a - b);
    return name && cells.length ? [{ name, cells }] : [];
  }).slice(0, MAXTAGS);
  return { fc: [...x.fc], pc: [...x.pc], tags };
}

/** Mezcla a partir de una rejilla guardada (o la de entrada), sin nada marcado. */
export function mixFrom(saved) {
  const g = parseSaved(saved);
  return g ? { ...g, sel: new Array((g.fc.length + 1) * (g.pc.length + 1)).fill(false) } : newMix();
}
/** Lo que se guarda con la canción; null si es la de entrada sin etiquetas (no hace falta guardar nada). */
export function savedOf(m) {
  const d = newMix();
  if (!m.tags.length && String(m.fc) === String(d.fc) && String(m.pc) === String(d.pc)) return null;
  return { fc: [...m.fc], pc: [...m.pc], tags: m.tags.map((t) => ({ name: t.name, cells: [...t.cells] })) };
}

/** Con «Realzar», lo no seleccionado suena a esto (unos -14 dB); con «Aislar», nada. */
export const SOFT = 0.2;
/** Ganancia de cada casilla para el motor. */
export function cellGains(m, soft = false) {
  const any = m.sel.some(Boolean);
  return m.sel.map((s) => (!any || s ? 1 : soft ? SOFT : 0));
}
export const engineParams = (m, soft = false) => ({ fc: [...m.fc], pc: [...m.pc], cells: cellGains(m, soft) });

/** Cambia los cortes: cada casilla nueva hereda lo de la vieja que contenía su centro (marca y etiquetas). */
export function regrid(m, fc, pc) {
  const oc = colsOf(m);
  const find = (cuts, v) => { let i = 0; while (i < cuts.length && v > cuts[i]) i++; return i; };
  const from = []; // casilla nueva → casilla vieja
  for (let r = 0; r <= fc.length; r++) {
    for (let c = 0; c <= pc.length; c++) {
      const f0 = r ? fc[r - 1] : FMIN, f1 = r < fc.length ? fc[r] : FMAX, p0 = c ? pc[c - 1] : -1, p1 = c < pc.length ? pc[c] : 1;
      from.push(find(m.fc, Math.sqrt(f0 * f1)) * oc + find(m.pc, (p0 + p1) / 2));
    }
  }
  const tags = m.tags.map((t) => ({ ...t, cells: from.flatMap((o, i) => (t.cells.includes(o) ? [i] : [])) })).filter((t) => t.cells.length);
  return { fc, pc, tags, sel: from.map((o) => !!m.sel[o]) };
}

export const canAddF = (m, f) => m.fc.length < MAXCUTS && f > FLIM[0] && f < FLIM[1] && m.fc.every((x) => Math.max(f, x) / Math.min(f, x) >= FSEP);
export const canAddP = (m, p) => m.pc.length < MAXCUTS && Math.abs(p) < PLIM && m.pc.every((x) => Math.abs(p - x) >= PSEP);
export const addF = (m, f) => (canAddF(m, f) ? regrid(m, [...m.fc, f].sort((a, b) => a - b), m.pc) : m);
export const addP = (m, p) => (canAddP(m, p) ? regrid(m, m.fc, [...m.pc, p].sort((a, b) => a - b)) : m);
export const removeF = (m, i) => regrid(m, m.fc.filter((_, j) => j !== i), m.pc);
export const removeP = (m, i) => regrid(m, m.fc, m.pc.filter((_, j) => j !== i));

/** Mueve un corte sin pasar de sus vecinos (las casillas no cambian). */
export function moveF(m, i, f) {
  const lo = i ? m.fc[i - 1] * FSEP : FLIM[0], hi = i < m.fc.length - 1 ? m.fc[i + 1] / FSEP : FLIM[1];
  const fc = [...m.fc];
  fc[i] = Math.min(hi, Math.max(lo, f));
  return { ...m, fc };
}
export function moveP(m, i, p) {
  const lo = i ? m.pc[i - 1] + PSEP : -PLIM, hi = i < m.pc.length - 1 ? m.pc[i + 1] - PSEP : PLIM;
  const pc = [...m.pc];
  pc[i] = Math.min(hi, Math.max(lo, p));
  return { ...m, pc };
}

export function toggleCell(m, i) {
  const sel = [...m.sel];
  sel[i] = !sel[i];
  return { ...m, sel };
}
export const invert = (m) => ({ ...m, sel: m.sel.map((s) => !s) });
export const clearSel = (m) => ({ ...m, sel: m.sel.map(() => false) });

/** ¿Están marcadas todas las casillas de la etiqueta? */
export const tagOn = (m, t) => t.cells.length > 0 && t.cells.every((i) => m.sel[i]);
/** Pulsar una etiqueta: si estaba entera, desmarca sus casillas; si no, las marca (se suma a lo que hubiera). */
export function toggleTag(m, k) {
  const t = m.tags[k];
  if (!t) return m;
  const on = !tagOn(m, t), sel = [...m.sel];
  for (const i of t.cells) sel[i] = on;
  return { ...m, sel };
}
/** Guarda lo marcado como etiqueta (con ese nombre, la sustituye). */
export function addTag(m, name) {
  const n = String(name ?? '').trim().slice(0, NAMELEN);
  const cells = m.sel.flatMap((s, i) => (s ? [i] : []));
  if (!n || !cells.length) return m;
  const same = m.tags.findIndex((t) => t.name.toLowerCase() === n.toLowerCase());
  const tags = [...m.tags];
  if (same >= 0) tags[same] = { name: n, cells };
  else if (tags.length < MAXTAGS) tags.push({ name: n, cells });
  else return m;
  return { ...m, tags };
}
export function renameTag(m, k, name) {
  const n = String(name ?? '').trim().slice(0, NAMELEN);
  if (!n || !m.tags[k] || m.tags.some((t, j) => j !== k && t.name.toLowerCase() === n.toLowerCase())) return m;
  return { ...m, tags: m.tags.map((t, j) => (j === k ? { ...t, name: n } : t)) };
}
export const removeTag = (m, k) => ({ ...m, tags: m.tags.filter((_, j) => j !== k) });

export const hz = (f) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 0 : 1).replace('.', ',').replace(/,0$/, '')} kHz` : `${Math.round(f)} Hz`);

/**
 * ¿Se puede capturar el audio de una pestaña? Solo en Chrome, Edge y demás Chromium de ordenador:
 * Firefox y Safari no comparten el audio de las pestañas, y en móviles y tabletas no hay captura.
 */
export function mixerSupport(nav = globalThis.navigator) {
  const ua = nav?.userAgentData;
  const chromium = !!ua?.brands?.some((b) => /Chromium/i.test(b.brand));
  const mobile = !!ua?.mobile || /Android|iPhone|iPad|Mobile/i.test(nav?.userAgent || '');
  const capture = typeof nav?.mediaDevices?.getDisplayMedia === 'function';
  return { ok: chromium && !mobile && capture, mobile };
}
