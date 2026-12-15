/**
 * Ventana del mezclador. Captura el audio de la pestaña de ChordBook (con lo que suene en su
 * reproductor de Spotify o YouTube), la deja en silencio y suena aquí, pasado por la rejilla.
 * Tiene que ser otra ventana: si ChordBook se capturase a sí misma, también capturaría lo que
 * suena filtrado (y se acoplaría) o lo dejaría en silencio con el resto.
 *
 * Habla con la app por el canal 'chordbook-mixer': recibe la canción que suena y avisa de si
 * está capturando. La rejilla se guarda en este navegador.
 */
import {
  newGrid, parseGrid, engineParams, describe, rowsOf, colsOf, rowSpan, colSpan, cellName, hz,
  canAddF, canAddP, addF, addP, removeF, removeP, moveF, moveP, FMIN, FMAX, mixerSupport,
} from './mixer.js';

const $ = (s) => document.querySelector(s);
const KEY = 'chordbook.mixer';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let grid = newGrid();
try { grid = parseGrid(JSON.parse(localStorage.getItem(KEY))); } catch { /* la de siempre */ }

const chan = 'BroadcastChannel' in window ? new BroadcastChannel('chordbook-mixer') : null;
const say = (m) => chan?.postMessage(m);

// ---------- Audio ----------
let ac = null, node = null, stream = null, source = null, inL, inR, outL, outR;

function push() {
  try { localStorage.setItem(KEY, JSON.stringify(grid)); } catch { /* sin sitio: no pasa nada */ }
  node?.port.postMessage(engineParams(grid));
  const { lead, names } = describe(grid);
  $('#mx-now').innerHTML = names.length ? `${lead}: <span>${names.map(esc).join(' + ')}</span>` : `${lead}. <small>Pulsa una casilla para elegir.</small>`;
  document.querySelectorAll('[data-m]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === grid.mode)));
}

async function engine() {
  if (node) return;
  ac ||= new AudioContext({ latencyHint: 'playback' });
  await ac.audioWorklet.addModule('js/sep-worklet.js');
  node = new AudioWorkletNode(ac, 'sep', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
  const an = () => { const x = ac.createAnalyser(); x.fftSize = 4096; x.smoothingTimeConstant = 0.6; return x; };
  const sOut = ac.createChannelSplitter(2);
  outL = an(); outR = an();
  sOut.connect(outL, 0); sOut.connect(outR, 1);
  node.connect(sOut);
  node.connect(ac.destination);
  node.port.postMessage(engineParams(grid));
}

/** Conecta un flujo de audio estéreo al motor (la captura, o uno de prueba). */
async function listen(s) {
  await engine();
  await ac.resume();
  source?.disconnect();
  stream = s;
  source = ac.createMediaStreamSource(s);
  const an = () => { const x = ac.createAnalyser(); x.fftSize = 4096; x.smoothingTimeConstant = 0.6; return x; };
  const sIn = ac.createChannelSplitter(2);
  inL = an(); inR = an();
  source.connect(sIn); sIn.connect(inL, 0); sIn.connect(inR, 1);
  source.connect(node);
  for (const t of s.getAudioTracks()) t.addEventListener('ended', stop);
  status();
}

function stop() {
  for (const t of stream?.getTracks() || []) t.stop();
  source?.disconnect();
  stream = null; source = null; inL = inR = null;
  status();
}

// Audio tal cual: sin los retoques de micrófono (cancelación de eco, ruido, volumen automático).
// Con ellos, Chrome lo pasa a mono (adiós a la posición) y la cancelación de eco se come la música
// que sale por los altavoces (chisporrotea). Tienen que ir en la petición: después ya no se quitan.
const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 };
let plain = false; // si este Chrome no arranca así, la siguiente vez se pide sin más

async function start() {
  $('#mx-err').hidden = true;
  let s;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'browser', frameRate: 1, width: 320, height: 240 },
      audio: plain ? { suppressLocalAudioPlayback: true } : { suppressLocalAudioPlayback: true, ...RAW },
      preferCurrentTab: false, selfBrowserSurface: 'exclude', systemAudio: 'exclude', surfaceSwitching: 'include', monitorTypeSurfaces: 'exclude',
    });
  } catch (e) {
    if (e?.name === 'NotAllowedError') return; // cancelado
    if (!plain && ['NotReadableError', 'OverconstrainedError', 'TypeError'].includes(e?.name)) {
      plain = true;
      error('Chrome no ha podido dar el audio sin retocar. Vuelve a pulsar «Empezar» para intentarlo de la otra forma (puede sonar en mono).');
    } else error('No se ha podido capturar la pestaña. Vuelve a intentarlo.');
    return;
  }
  const track = s.getAudioTracks()[0];
  if (!track) {
    for (const t of s.getTracks()) t.stop();
    error('Esa pestaña se ha compartido sin audio: vuelve a pulsar «Empezar» y deja marcado «Compartir también el audio de la pestaña».');
    return;
  }
  // El vídeo no hace falta para nada, pero si se para, Chrome podría dar por acabada la captura.
  await listen(s);
  const st = track.getSettings?.() || {};
  if (st.channelCount === 1) error('Chrome está dando el audio en mono: lo de izquierda, centro y derecha no se distingue (las franjas de frecuencia sí funcionan).');
  else if (st.echoCancellation || st.noiseSuppression) error('Chrome está retocando el audio (cancelación de eco o de ruido): puede chisporrotear.');
}

function error(msg) {
  const e = $('#mx-err');
  e.textContent = msg;
  e.hidden = false;
}

function status() {
  const on = !!stream;
  $('#mx-status').innerHTML = on
    ? '<span class="live">Filtrando ChordBook</span><button type="button" id="mx-stop">Parar</button>'
    : '<button type="button" id="mx-start" class="mx-start">Empezar</button>';
  $('#mx-help').hidden = on;
  say({ type: 'on', on });
}

$('#mx-status').addEventListener('click', (e) => {
  if (e.target.closest('#mx-start')) start();
  else if (e.target.closest('#mx-stop')) stop();
});
document.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => { grid = { ...grid, mode: b.dataset.m }; push(); }));
$('#mx-clear').addEventListener('click', () => { grid = { ...grid, marks: grid.marks.map(() => false) }; push(); });

if (chan) {
  chan.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === 'song') $('#mx-song').textContent = m.title ? `${m.title}${m.artist ? ` · ${m.artist}` : ''}` : '';
    else if (m.type === 'ask') say({ type: 'on', on: !!stream });
  };
  say({ type: 'hello' });
}
window.addEventListener('pagehide', () => say({ type: 'on', on: false }));

if (!mixerSupport().ok) {
  $('#mx-help').innerHTML = '<p><b>Este navegador no puede capturar el audio de una pestaña.</b> Abre ChordBook en Chrome o Edge en el ordenador.</p>';
}

// ---------- Rejilla ----------
const cv = $('#mx-map'), g2 = cv.getContext('2d');
let W = 0, H = 0;
const GL = 58, GB = 32, TOP = 6, RIGHT = 6;
new ResizeObserver(() => {
  const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1;
  W = r.width; H = r.height; cv.width = Math.round(W * d); cv.height = Math.round(H * d); g2.setTransform(d, 0, 0, d, 0, 0);
}).observe(cv);
const x0 = () => GL, x1 = () => W - RIGHT, y0 = () => TOP, y1 = () => H - GB;
const xOf = (p) => x0() + ((p + 1) / 2) * (x1() - x0());
const pOf = (x) => ((x - x0()) / (x1() - x0())) * 2 - 1;
const yOf = (f) => y1() - (Math.log(f / FMIN) / Math.log(FMAX / FMIN)) * (y1() - y0());
const fOf = (y) => FMIN * (FMAX / FMIN) ** ((y1() - y) / (y1() - y0()));

function hit(x, y) {
  for (let i = 0; i < grid.fc.length; i++) if (Math.abs(y - yOf(grid.fc[i])) < 8 && x >= 0 && x <= x1()) return { kind: 'fcut', i };
  for (let i = 0; i < grid.pc.length; i++) if (Math.abs(x - xOf(grid.pc[i])) < 8 && y >= y0() && y <= H) return { kind: 'pcut', i };
  if (x >= x0() && x <= x1() && y >= y0() && y <= y1()) {
    let r = 0; while (r < grid.fc.length && fOf(y) > grid.fc[r]) r++;
    let c = 0; while (c < grid.pc.length && pOf(x) > grid.pc[c]) c++;
    return { kind: 'cell', r, c };
  }
  if (x < x0() && y >= y0() && y <= y1()) return { kind: 'addf', f: fOf(y) };
  if (y > y1() && x >= x0() && x <= x1()) return { kind: 'addp', p: pOf(x) };
  return null;
}
const at = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

let hover = null, drag = null;
cv.addEventListener('pointermove', (e) => {
  const [x, y] = at(e);
  if (drag) {
    if (drag.kind === 'fcut') {
      drag.out = y > y1() + 26 || y < y0() - 4 || x > x1() + 30;
      grid = moveF(grid, drag.i, fOf(y));
    } else {
      drag.out = x < x0() - 26 || x > x1() + 4 || y < y0() - 20;
      grid = moveP(grid, drag.i, pOf(x));
    }
    push();
    return;
  }
  hover = hit(x, y);
  cv.style.cursor = !hover ? 'default' : hover.kind === 'fcut' ? 'ns-resize' : hover.kind === 'pcut' ? 'ew-resize'
    : hover.kind === 'addf' ? (canAddF(grid, hover.f) ? 'copy' : 'not-allowed')
      : hover.kind === 'addp' ? (canAddP(grid, hover.p) ? 'copy' : 'not-allowed') : 'pointer';
});
cv.addEventListener('pointerleave', () => { if (!drag) hover = null; });
cv.addEventListener('pointerdown', (e) => {
  const h = hit(...at(e));
  hover = h;
  if (!h) return;
  if (h.kind === 'fcut' || h.kind === 'pcut') { drag = { ...h, out: false }; cv.setPointerCapture(e.pointerId); return; }
  if (h.kind === 'cell') {
    const marks = [...grid.marks], i = h.r * colsOf(grid) + h.c;
    marks[i] = !marks[i];
    grid = { ...grid, marks };
  } else if (h.kind === 'addf') grid = addF(grid, h.f);
  else if (h.kind === 'addp') grid = addP(grid, h.p);
  push();
});
const removeCut = (kind, i) => { grid = kind === 'fcut' ? removeF(grid, i) : removeP(grid, i); hover = null; push(); };
cv.addEventListener('pointerup', () => { if (drag?.out) removeCut(drag.kind, drag.i); drag = null; });
cv.addEventListener('dblclick', (e) => {
  const h = hit(...at(e));
  if (h?.kind === 'fcut' || h?.kind === 'pcut') removeCut(h.kind, h.i);
});

function cells() {
  const any = grid.marks.some(Boolean), R = rowsOf(grid), C = colsOf(grid);
  for (let r = 0; r < R; r++) {
    for (let c = 0; c < C; c++) {
      const [f0, f1] = rowSpan(grid, r), [p0, p1] = colSpan(grid, c);
      const a = xOf(p0), b = xOf(p1), top = yOf(f1), bot = yOf(f0);
      const m = grid.marks[r * C + c], solo = grid.mode === 'solo', sounds = !any || (solo ? m : !m);
      g2.fillStyle = m ? (solo ? 'rgba(255,90,54,.30)' : 'rgba(0,0,0,.35)') : sounds ? 'rgba(255,90,54,.10)' : 'rgba(255,255,255,.015)';
      g2.fillRect(a + 1, top + 1, b - a - 2, bot - top - 2);
      if (m) {
        g2.strokeStyle = solo ? '#ff5a36' : 'rgba(255,255,255,.35)'; g2.lineWidth = 2;
        g2.strokeRect(a + 2, top + 2, b - a - 4, bot - top - 4); g2.lineWidth = 1;
        if (!solo) {
          g2.strokeStyle = 'rgba(255,255,255,.18)'; g2.beginPath();
          g2.moveTo(a + 3, top + 3); g2.lineTo(b - 3, bot - 3); g2.moveTo(b - 3, top + 3); g2.lineTo(a + 3, bot - 3); g2.stroke();
        }
      }
      if (hover?.kind === 'cell' && hover.r === r && hover.c === c) { g2.fillStyle = 'rgba(255,255,255,.06)'; g2.fillRect(a + 1, top + 1, b - a - 2, bot - top - 2); }
      const name = cellName(grid, r, c);
      if ((name === 'voz' || name === 'bajo y bombo') && b - a > 60 && bot - top > 26) {
        g2.fillStyle = sounds ? '#ffb19e' : '#6d7385'; g2.font = '600 13px system-ui, sans-serif';
        g2.fillText(name, a + 8, top + 18);
      }
    }
  }
}
function axes() {
  g2.font = '12px system-ui, sans-serif'; g2.fillStyle = '#7d8396';
  for (const f of [50, 100, 250, 500, 1000, 2500, 5000, 10000]) if (grid.fc.every((g) => Math.abs(yOf(g) - yOf(f)) > 14)) g2.fillText(hz(f), 4, yOf(f) + 4);
  g2.fillStyle = '#a7adbd'; g2.font = '13px system-ui, sans-serif';
  g2.fillText('Izquierda', x0() + 4, H - 10);
  g2.textAlign = 'center'; g2.fillText('Centro', xOf(0), H - 10);
  g2.textAlign = 'right'; g2.fillText('Derecha', x1() - 4, H - 10); g2.textAlign = 'left';
  const line = (kind, i) => {
    const act = (drag?.kind === kind && drag.i === i) || (hover?.kind === kind && hover.i === i), out = drag?.kind === kind && drag.i === i && drag.out;
    g2.strokeStyle = out ? '#ff5a36' : act ? '#ffd2c6' : 'rgba(255,177,158,.65)'; g2.lineWidth = act ? 2 : 1.25;
    g2.setLineDash(out ? [6, 5] : []);
    g2.fillStyle = out ? '#ff5a36' : '#ffb19e';
    return out;
  };
  grid.fc.forEach((f, i) => {
    const y = yOf(f), out = line('fcut', i);
    g2.beginPath(); g2.moveTo(x0() - 4, y); g2.lineTo(x1(), y); g2.stroke(); g2.setLineDash([]);
    g2.font = '600 12px system-ui, sans-serif'; g2.fillText(out ? 'quitar' : hz(f), 4, y + 4);
  });
  grid.pc.forEach((p, i) => {
    const x = xOf(p), out = line('pcut', i);
    g2.beginPath(); g2.moveTo(x, y0()); g2.lineTo(x, y1() + 6); g2.stroke(); g2.setLineDash([]);
    g2.beginPath(); g2.arc(x, y1() + 6, 4, 0, Math.PI * 2); g2.fill();
    if (out) { g2.font = '600 12px system-ui, sans-serif'; g2.textAlign = 'center'; g2.fillText('quitar', x, y1() + 22); g2.textAlign = 'left'; }
  });
  g2.lineWidth = 1;
  const ghost = (ax, ay, bx, by, label, lx, ly, align) => {
    g2.strokeStyle = 'rgba(255,255,255,.35)'; g2.setLineDash([3, 4]);
    g2.beginPath(); g2.moveTo(ax, ay); g2.lineTo(bx, by); g2.stroke(); g2.setLineDash([]);
    g2.fillStyle = '#eceef3'; g2.font = '600 12px system-ui, sans-serif'; g2.textAlign = align; g2.fillText(label, lx, ly); g2.textAlign = 'left';
  };
  if (!drag && hover?.kind === 'addf' && canAddF(grid, hover.f)) { const y = yOf(hover.f); ghost(x0(), y, x1(), y, `+ ${hz(hover.f)}`, 4, y + 4, 'left'); }
  if (!drag && hover?.kind === 'addp' && canAddP(grid, hover.p)) { const x = xOf(hover.p); ghost(x, y0(), x, y1(), '+ corte', x, y1() + 16, 'center'); }
}
let bL, bR;
function dots(aL, aR, color) {
  if (!bL || bL.length !== aL.frequencyBinCount) { bL = new Float32Array(aL.frequencyBinCount); bR = new Float32Array(aL.frequencyBinCount); }
  aL.getFloatFrequencyData(bL); aR.getFloatFrequencyData(bR);
  const bin = ac.sampleRate / aL.fftSize, minDb = -85;
  g2.fillStyle = color;
  for (let k = 2; k < bL.length; k++) {
    const f = k * bin, db = Math.max(bL[k], bR[k]);
    if (f < FMIN || f > FMAX || db < minDb) continue;
    const l = 10 ** (bL[k] / 20), r = 10 ** (bR[k] / 20), p = (r * r - l * l) / (r * r + l * l + 1e-12);
    const s = Math.min(5, 1 + (db - minDb) / 9);
    g2.globalAlpha = Math.min(1, 0.25 + (db - minDb) / 40);
    g2.fillRect(xOf(p * 0.97) - s / 2, yOf(f) - s / 2, s, s);
  }
  g2.globalAlpha = 1;
}
function draw() {
  requestAnimationFrame(draw);
  if (!W) return;
  g2.clearRect(0, 0, W, H);
  cells();
  if (inL) { dots(inL, inR, 'rgba(180,186,204,.45)'); dots(outL, outR, '#ff6b4a'); }
  axes();
}
requestAnimationFrame(draw);
push();
status();

// Para las pruebas: escuchar un flujo cualquiera en vez de una pestaña.
window.__mixer = { listen, get grid() { return grid; }, get out() { return [outL, outR]; } };
