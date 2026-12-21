import test from 'node:test';
import assert from 'node:assert/strict';
import { detectChords, Chromagram, STEP, keyOf, clock, Pulse, chordsText, parseChords } from '../js/harmony.js';
import { Sep } from '../js/sep.js';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const name = (g) => NAMES[g.root] + g.suffix;
const rng = (seed) => { let x = seed; return () => (x = (x * 16807) % 2147483647) / 2147483647; };
/** Notas de un acorde (pc) con su peso. */
const CH = { Am: [[9, 1], [0, 0.8], [4, 0.9]], F: [[5, 1], [9, 0.8], [0, 0.9]], C: [[0, 1], [4, 0.8], [7, 0.9]], G: [[7, 1], [11, 0.8], [2, 0.9]], G7: [[7, 1], [11, 0.8], [2, 0.9], [5, 0.7]], Dm: [[2, 1], [5, 0.8], [9, 0.9]] };

test('acordes: una progresión con ruido sale entera, en su sitio y sin saltos', () => {
  const rand = rng(5), prog = ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G'], len = 20; // 2 s cada uno
  const g = new Chromagram();
  prog.forEach((c, k) => {
    for (let s = 0; s < len; s++) {
      const v = new Float64Array(12).map(() => rand() * 0.25); // ruido y notas de paso
      for (const [pc, w] of CH[c]) v[pc] += w;
      if (rand() < 0.1) v[Math.floor(rand() * 12)] += 0.8; // alguna nota suelta fuerte
      g.add((k * len + s) * STEP, v);
    }
  });
  const { segs } = g.detect();
  assert.deepEqual(segs.map(name), prog, segs.map((x) => `${clock(x.t0)} ${name(x)}`).join(' '));
  segs.forEach((x, k) => assert.ok(Math.abs(x.t0 - k * 2) <= 0.3, `${name(x)} empieza en ${x.t0}`));
  assert.ok(Math.abs(g.secs() - 16) < 0.2);
});

test('acordes: séptimas, huecos sin escuchar y la tonalidad', () => {
  const g = new Chromagram();
  const put = (c, from, n) => { for (let s = 0; s < n; s++) { const v = new Float64Array(12); for (const [pc, w] of CH[c]) v[pc] += w; g.add((from + s) * STEP, v); } };
  put('C', 0, 20); put('Dm', 20, 20); put('G7', 40, 20); put('C', 80, 20); // de 6 a 8 s, sin escuchar
  const { segs, key } = g.detect();
  assert.deepEqual(segs.map(name), ['C', 'Dm', 'G7', 'C']);
  assert.ok(Math.abs(segs[2].t1 - 6) < 0.15 && Math.abs(segs[3].t0 - 8) < 0.15, 'el hueco corta');
  assert.deepEqual(key, { pc: 0, minor: false }, 'Do mayor');
  assert.equal(keyOf([null]), null);
  assert.equal(clock(65.4), '1:05');
});

test('acordes: del audio, pasando por el motor (con el bajo y sus armónicos)', () => {
  const SR = 44100, secs = 8, n = SR * secs;
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  // Am F C G, 2 s cada uno: tríada en la 4.ª octava, con armónicos, y el bajo en la raíz
  const prog = [[57, [69, 72, 76]], [53, [65, 69, 72]], [48, [64, 67, 72]], [55, [67, 71, 74]]];
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [bass, notes] = prog[Math.floor(i / (2 * SR)) % 4];
    let v = 0.25 * Math.sin(2 * Math.PI * hz(bass - 12) * i / SR);
    for (const m of notes) for (let h = 1; h <= 4; h++) v += (0.12 / h) * Math.sin(2 * Math.PI * hz(m) * h * i / SR);
    x[i] = v * 0.6;
  }
  const s = new Sep(SR), g = new Chromagram(), o = new Float32Array(128), o2 = new Float32Array(128);
  for (let i = 0; i + 128 <= n; i += 128) {
    s.run(x.subarray(i, i + 128), x.subarray(i, i + 128), o, o2);
    if (s.tickHops >= 8) { const t = s.takeTick(); g.add((i + 128 - s.delay) / SR - (8 * 512) / SR / 2, t.chroma); }
  }
  const { segs, key } = g.detect();
  assert.deepEqual(segs.map(name), ['Am', 'F', 'C', 'G'], segs.map((z) => `${z.t0.toFixed(1)} ${name(z)}`).join(' '));
  segs.slice(1).forEach((z, k) => assert.ok(Math.abs(z.t0 - (k + 1) * 2) <= 0.3, `${name(z)} en ${z.t0}`));
  assert.ok(key && [[0, false], [9, true]].some(([pc, m]) => key.pc === pc && key.minor === m), `Do mayor o La menor: ${JSON.stringify(key)}`);
});

test('pulso: el tempo y los tiempos, del audio pasando por el motor (el bombo, no los platos)', () => {
  const SR = 44100, BPM = 100, P = 60 / BPM, secs = 14, n = SR * secs, off0 = 0.37, rand = rng(3);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR, b = (t - off0) / P, ph = (b - Math.floor(b)) * P, ph2 = ph - P / 2;
    let v = 0.15 * Math.sin(2 * Math.PI * 220 * t) + 0.1 * Math.sin(2 * Math.PI * 261.6 * t);
    if (t > off0 && ph < 0.12) v += 0.8 * Math.exp(-ph * 30) * Math.sin(2 * Math.PI * (55 + 80 * Math.exp(-ph * 40)) * ph); // bombo en cada tiempo
    if (t > off0 && ph2 > 0 && ph2 < 0.04) v += 0.25 * Math.exp(-ph2 * 120) * (rand() * 2 - 1); // platos a contratiempo
    x[i] = v * 0.5;
  }
  const s = new Sep(SR), pu = new Pulse(), o = new Float32Array(128), o2 = new Float32Array(128);
  for (let i = 0; i + 128 <= n; i += 128) {
    s.run(x.subarray(i, i + 128), x.subarray(i, i + 128), o, o2);
    if (s.tickHops >= 8) {
      const t = s.takeTick(), at = (i + 128 - s.delay) / SR - (8 * 512) / SR / 2;
      t.flux.forEach((v, j) => pu.add(at + (j - (t.hops - 1) / 2) * 512 / SR, v));
    }
  }
  const r = pu.beats();
  assert.ok(r && Math.abs(r.bpm - BPM) <= 1, `bpm ${r?.bpm}`);
  const errs = r.beats.filter((b) => b > 2 && b < secs - 1).map((b) => { const d = ((b - off0) / P) % 1; return (d > 0.5 ? d - 1 : d) * P; });
  assert.ok(errs.length >= 15 && errs.every((e) => Math.abs(e) < 0.08), `en el bombo: ${errs.map((e) => Math.round(e * 1000)).join(' ')}`);
  assert.equal(new Pulse().beats(), null, 'sin oír nada, no hay pulso');
});

test('acordes por intervalos del pulso: sin cambios sueltos, y corregidos dentro de cada intervalo', () => {
  // 120 bpm: un acorde por compás (2 s), y a mitad de cada compás medio segundo de otro (notas de paso)
  const rand = rng(9), prog = ['Am', 'F', 'C', 'G', 'Am', 'F'], blip = ['Dm', 'C', 'G', 'Dm', 'Dm', 'C'];
  const g = new Chromagram();
  prog.forEach((c, k) => {
    for (let s = 0; s < 20; s++) {
      const v = new Float64Array(12).map(() => rand() * 0.15);
      for (const [pc, w] of CH[s >= 9 && s < 15 ? blip[k] : c]) v[pc] += w;
      g.add((k * 20 + s) * STEP, v);
    }
  });
  const free = g.detect().segs.map(name);
  assert.ok(free.length > prog.length, `libre, salta: ${free.join(' ')}`);
  const beats = Array.from({ length: 26 }, (_, i) => i * 0.5);
  for (const every of [4, 8]) {
    const { segs } = g.detect({ beats, every });
    if (every === 4) {
      assert.deepEqual(segs.map(name), prog, `cada compás: ${segs.map((z) => `${z.t0} ${name(z)}`).join(' ')}`);
      segs.forEach((z, k) => assert.ok(Math.abs(z.t0 - k * 2) < 0.01 && Math.abs(z.t1 - (k + 1) * 2) < 0.01, `${name(z)} de ${z.t0} a ${z.t1}`));
    } else assert.ok(segs.length <= 3 && segs.every((z) => Math.abs(z.t0 % 4) < 0.01 || z.t0 === 0), `cada dos compases: ${segs.map((z) => `${z.t0} ${name(z)}`).join(' ')}`);
  }
});

test('acordes en texto: transpuestos, corregibles y de vuelta al tono original', () => {
  const ev = [[0, 2, 9, 'm'], [61.5, 2, 5, '7']];
  const txt = chordsText(ev, { latin: true, off: 2 });
  assert.equal(txt, '0:00.0  Sim    2\n1:01.5  Sol7   2');
  assert.deepEqual(parseChords(txt, { off: 2 }), { ev, errors: [] });
  assert.deepEqual(parseChords('# hola\n0:01,5 Am 0,5\n\nmal\n2 G 0'), { ev: [[1.5, 0.5, 9, 'm']], errors: [4, 5] });
});

test('acordes en texto: con bajo («C/E»), ida y vuelta y transportado', () => {
  const ev = [[0, 2, 0, '', 4], [2, 2, 9, 'm7'], [4, 1.5, 7, '7sus4', 11]];
  const txt = chordsText(ev, { off: 2 });
  assert.match(txt, /D\/F#/);
  assert.deepEqual(parseChords(txt, { off: 2 }), { ev, errors: [] });
  assert.deepEqual(parseChords('0:00 Do/Mi 2').ev, [[0, 2, 0, '', 4]]);
});

test('tocar los acordes desde un segundo de la canción', async () => {
  const { synthChords } = await import('../js/harmony.js');
  const starts = [];
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = () => ({ gain: param(), frequency: param(), connect(x) { return x || this; }, disconnect() {}, start(at) { this.at = at; }, stop(at) { starts.push([this.at, at]); } });
  const ctx = { currentTime: 0, destination: {}, createGain: node, createOscillator: node };
  const ev = [[0, 2, 0, ''], [2, 2, 9, 'm'], [4, 2, 5, '']];
  const p = synthChords(ctx, ev, { from: 3 });
  p.stop();
  // El La menor por su segundo que queda (desde ya) y el Fa, un segundo después
  const ats = [...new Set(starts.map(([a]) => +a.toFixed(2)))];
  assert.deepEqual(ats, [0.1, 1.1]);
  assert.equal(p.dur, 3);
  const all = synthChords(ctx, ev, {});
  all.stop();
  assert.equal(all.dur, 6);
});

test('cómo suena un acorde en guitarra y en piano', async () => {
  const { voicing, synthChords } = await import('../js/harmony.js');
  // Do en guitarra: Do3 Sol3 Do4 Mi4 Sol4; La menor: La2 Mi3 La3 Do4 Mi4
  assert.deepEqual(voicing(0, '', 'guitar'), [48, 55, 60, 64, 67]);
  assert.deepEqual(voicing(9, 'm', 'guitar'), [45, 52, 57, 60, 64]);
  assert.ok(voicing(7, '7', 'guitar').length <= 6);
  assert.ok(voicing(4, 'maj7', 'guitar').every((m) => m >= 40 && m <= 72));
  // Piano: el bajo (y su octava) y el acorde cerrado
  const p = voicing(2, 'm7', 'piano');
  assert.deepEqual(p.slice(0, 2), [38, 50]);
  assert.deepEqual(p.slice(2).map((m) => m % 12).sort((a, b) => a - b), [0, 2, 5, 9]);
  // Rasgueado: cada cuerda un poco después
  const starts = [];
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = () => ({ gain: param(), frequency: param(), Q: param(), connect(x) { return x || this; }, disconnect() {}, start(at) { starts.push(at); }, stop() {} });
  const ctx = { currentTime: 0, destination: {}, createGain: node, createOscillator: node, createBiquadFilter: node };
  synthChords(ctx, [[0, 2, 0, '']], { voice: 'guitar' }).stop();
  assert.equal(starts.length, 5);
  assert.ok(starts[4] - starts[0] > 0.08);
});

test('varias pistas sintetizadas siguiendo a un reproductor (y al saltar, desde ahí)', async () => {
  const { ChordSynth } = await import('../js/harmony.js');
  const notes = [];
  let buses = 0;
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
  const node = () => ({ gain: param(), frequency: param(), Q: param(), connect(x) { return x || this; }, disconnect() {}, start(at) { notes.push(at); }, stop() {} });
  const ctx = { currentTime: 10, destination: {}, createGain: () => { buses++; return node(); }, createOscillator: node, createBiquadFilter: node };
  const s = new ChordSynth(ctx);
  const chords = [[0, 2, 0, ''], [2, 2, 9, 'm'], [4, 2, 5, '']], bass = [[0, 1, 0, '', null, 36], [1, 1, 7, '', null, 43], [2, 1, 9, '', null, 45]];
  s.set([{ ev: chords, voice: 'piano' }, { ev: bass, bass: true }, { ev: [] }]);
  assert.equal(s.tracks.length, 2); // la vacía, fuera
  s.sync(0.5);
  // Lo que toca hasta el segundo 2: el Do (en curso, desde ya) y dos notas del bajo
  assert.ok(notes.length > 0 && notes.every((a) => a >= 10 && a < 11.6));
  const n1 = notes.length;
  s.sync(0.5); // nada nuevo
  assert.equal(notes.length, n1);
  ctx.currentTime = 11; s.sync(1.5); // sigue: el La menor y la nota del segundo 2
  assert.ok(notes.length > n1);
  assert.ok(notes.slice(n1).every((a) => Math.abs(a - 11.53) < 0.05));
  // Un salto (o parar): corta y vuelve a empezar desde ahí
  const b0 = buses;
  ctx.currentTime = 11.2; s.sync(4.5);
  assert.ok(buses > b0);
  assert.ok(notes.at(-1) >= 11.2 && notes.at(-1) < 11.3);
  s.sync(null);
  assert.equal(s.playing, false);
});
