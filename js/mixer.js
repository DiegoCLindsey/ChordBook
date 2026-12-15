/**
 * Mezclador: la rejilla (cortes y casillas marcadas) y si el navegador puede capturar una pestaña.
 * Sin DOM: lo usan la ventana del mezclador (mixer-page.js), la app y las pruebas.
 *
 * Rejilla: fc son los cortes de frecuencia en Hz (de grave a agudo) y pc los de posición
 * (-1 izquierda … 1 derecha). Las casillas van por filas desde los graves y, en cada fila,
 * de izquierda a derecha: marks[r * columnas + c]. mode 'solo' deja oír lo marcado y 'quitar'
 * todo menos lo marcado. Sin marcas suena todo.
 */
export const FMIN = 30, FMAX = 16000, MAXCUTS = 6;
export const FSEP = 2 ** (1 / 3); // dos cortes de frecuencia, a 1/3 de octava como poco
export const PSEP = 0.12; // y dos de posición, a esto
export const FLIM = [40, 14000], PLIM = 0.92;

export const newGrid = () => ({ fc: [180, 5000], pc: [-0.3, 0.3], marks: new Array(9).fill(false), mode: 'solo' });

export const rowsOf = (g) => g.fc.length + 1;
export const colsOf = (g) => g.pc.length + 1;
export const rowSpan = (g, r) => [r ? g.fc[r - 1] : FMIN, r < g.fc.length ? g.fc[r] : FMAX];
export const colSpan = (g, c) => [c ? g.pc[c - 1] : -1, c < g.pc.length ? g.pc[c] : 1];

/** Una rejilla válida a partir de lo guardado, o la de siempre. */
export function parseGrid(x) {
  const ok = (cuts, lo, hi, sep, ratio) => Array.isArray(cuts) && cuts.length <= MAXCUTS
    && cuts.every((v, i) => Number.isFinite(v) && v >= lo && v <= hi && (!i || (ratio ? v / cuts[i - 1] : v - cuts[i - 1]) >= sep - 1e-9));
  if (!x || !ok(x.fc, FLIM[0], FLIM[1], FSEP, true) || !ok(x.pc, -PLIM, PLIM, PSEP, false)) return newGrid();
  const n = (x.fc.length + 1) * (x.pc.length + 1);
  const marks = Array.isArray(x.marks) && x.marks.length === n ? x.marks.map(Boolean) : new Array(n).fill(false);
  return { fc: [...x.fc], pc: [...x.pc], marks, mode: x.mode === 'quitar' ? 'quitar' : 'solo' };
}

/** Ganancia de cada casilla para el motor. */
export function cellGains(g) {
  const any = g.marks.some(Boolean);
  return g.marks.map((m) => (!any ? 1 : g.mode === 'solo' ? Number(m) : Number(!m)));
}
export const engineParams = (g) => ({ fc: [...g.fc], pc: [...g.pc], cells: cellGains(g) });

/** Cambia los cortes: cada casilla nueva hereda la marca de la vieja que contenía su centro. */
export function regrid(g, fc, pc) {
  const oc = colsOf(g);
  const find = (cuts, v) => { let i = 0; while (i < cuts.length && v > cuts[i]) i++; return i; };
  const marks = [];
  for (let r = 0; r <= fc.length; r++) {
    for (let c = 0; c <= pc.length; c++) {
      const f0 = r ? fc[r - 1] : FMIN, f1 = r < fc.length ? fc[r] : FMAX, p0 = c ? pc[c - 1] : -1, p1 = c < pc.length ? pc[c] : 1;
      marks.push(g.marks[find(g.fc, Math.sqrt(f0 * f1)) * oc + find(g.pc, (p0 + p1) / 2)]);
    }
  }
  return { ...g, fc, pc, marks };
}

export const canAddF = (g, f) => g.fc.length < MAXCUTS && f > FLIM[0] && f < FLIM[1] && g.fc.every((x) => Math.max(f, x) / Math.min(f, x) >= FSEP);
export const canAddP = (g, p) => g.pc.length < MAXCUTS && Math.abs(p) < PLIM && g.pc.every((x) => Math.abs(p - x) >= PSEP);
export const addF = (g, f) => (canAddF(g, f) ? regrid(g, [...g.fc, f].sort((a, b) => a - b), g.pc) : g);
export const addP = (g, p) => (canAddP(g, p) ? regrid(g, g.fc, [...g.pc, p].sort((a, b) => a - b)) : g);
export const removeF = (g, i) => regrid(g, g.fc.filter((_, j) => j !== i), g.pc);
export const removeP = (g, i) => regrid(g, g.fc, g.pc.filter((_, j) => j !== i));

/** Mueve un corte sin pasar de sus vecinos (las casillas no cambian). */
export function moveF(g, i, f) {
  const lo = i ? g.fc[i - 1] * FSEP : FLIM[0], hi = i < g.fc.length - 1 ? g.fc[i + 1] / FSEP : FLIM[1];
  const fc = [...g.fc];
  fc[i] = Math.min(hi, Math.max(lo, f));
  return { ...g, fc };
}
export function moveP(g, i, p) {
  const lo = i ? g.pc[i - 1] + PSEP : -PLIM, hi = i < g.pc.length - 1 ? g.pc[i + 1] - PSEP : PLIM;
  const pc = [...g.pc];
  pc[i] = Math.min(hi, Math.max(lo, p));
  return { ...g, pc };
}

export const hz = (f) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 0 : 1).replace('.', ',').replace(/,0$/, '')} kHz` : `${Math.round(f)} Hz`);

/** Nombre de una casilla: «voz» y «bajo y bombo» donde suelen estar; si no, sitio y franja. */
export function cellName(g, r, c) {
  const [f0, f1] = rowSpan(g, r), [p0, p1] = colSpan(g, c);
  if (p0 < 0 && p1 > 0) {
    if (f0 > 100 && f0 < 1000 && f1 > 1000) return 'voz';
    if (f0 < 70 && f1 <= 400) return 'bajo y bombo';
  }
  const mid = (p0 + p1) / 2;
  const where = p0 < 0 && p1 > 0 ? 'centro' : mid < -0.6 ? 'izquierda' : mid < 0 ? 'centro-izq.' : mid <= 0.6 ? 'centro-der.' : 'derecha';
  const band = r === 0 ? `graves (<${hz(f1)})` : r === g.fc.length ? `agudos (>${hz(f0)})` : `${hz(f0)}–${hz(f1)}`;
  return `${where} ${band}`;
}

/** Qué suena, en palabras: { lead, names }. */
export function describe(g) {
  const names = [];
  for (let r = 0; r < rowsOf(g); r++) for (let c = 0; c < colsOf(g); c++) if (g.marks[r * colsOf(g) + c]) names.push(cellName(g, r, c));
  if (!names.length) return { lead: 'Suena todo', names };
  return { lead: g.mode === 'solo' ? 'Suena solo' : 'Suena todo menos', names };
}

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
