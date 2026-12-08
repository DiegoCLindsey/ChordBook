import test from 'node:test';
import assert from 'node:assert/strict';
import { detectKey, makeCtx, suggestTransitions, inKey, quality, firstChord, lastChord } from '../js/music.js';
import { parse } from '../js/chordpro.js';

const key = (txt) => { const k = detectKey(parse(txt).lines); return k && `${k.pc}${k.minor ? 'm' : ''}`; };
const P = (root, suffix = '') => ({ root, suffix, bass: null });

test('tonalidad: puntúa todos los acordes, no solo el primero', () => {
  assert.equal(key('D D7 C A7\nBm Em G F#m A D'), '2'); // Re mayor aunque salga un Do
  assert.equal(key('Am F C G\nAm E7 Am'), '9m'); // La menor (con dominante mayor)
  assert.equal(key('C G Am F\nC G F C'), '0');
  assert.equal(key('Em C G D\nEm C G D Em'), '4m');
  assert.equal(key('Dm7 G7 Cmaj7'), '0'); // ii–V–I acaba en Do
  assert.equal(key('D A7 D A7\nD A7'), '2'); // acabar en la dominante no la vuelve tónica
  assert.equal(key('[Eb]uno [Bb/D]dos [Cm]tres [Ab]cuatro [F#]cinco'), '3');
  assert.equal(key('hola'), null);
});

test('tonalidad elegida a mano manda sobre la calculada', () => {
  const { lines } = parse('Am F C G');
  const ctx = makeCtx(lines, 2, 'american', false, 'auto', { pc: 0, minor: false });
  assert.deepEqual(ctx.key, { pc: 2, minor: false });
  assert.equal(ctx.keyChosen, true);
  assert.equal(makeCtx(lines, 0).keyChosen, false);
});

test('acordes de una tonalidad', () => {
  assert.equal(quality(P(0, 'm7b5')), 'dim');
  assert.equal(quality(P(0, 'maj7')), 'maj');
  assert.ok(inKey(P(4, '7'), { pc: 9, minor: true }));
  assert.ok(!inKey(P(1), { pc: 0, minor: false }));
  const { lines } = parse('[Intro]\nG C\nG       D\nhola que tal\nEm');
  assert.deepEqual(firstChord(lines).root, 7);
  assert.deepEqual(lastChord(lines).root, 4);
});

test('pasillos', () => {
  const t = (fk, last, tk, first) => suggestTransitions({ key: fk, last }, { key: tk, first });
  const G = { pc: 7, minor: false }, D = { pc: 2, minor: false }, C = { pc: 0, minor: false };
  // Misma tonalidad: directo primero
  let s = t(G, P(7), G, P(7));
  assert.equal(s[0].title, 'Directo');
  assert.ok(s.length >= 2 && s.length <= 3);
  // Sol → Re: dominante La7 y ii–V Em7–A7
  s = t(G, P(7), D, P(2));
  const dom = s.find((x) => x.title === 'Dominante');
  assert.deepEqual(dom.chords, [P(9, '7')]);
  // Hacia menor: iiø
  s = t(C, P(0), { pc: 9, minor: true }, P(9, 'm'));
  assert.equal(s[0].title, 'Directo'); // relativas
  s = t(C, P(0), { pc: 4, minor: true }, P(4, 'm'));
  assert.ok(s.some((x) => x.title === 'iiø – V' || x.title === 'Dominante'));
  // Subida de semitono: sin repetir la dominante
  s = t(C, P(0), { pc: 1, minor: false }, P(1));
  assert.equal(s[0].title, 'Subida de semitono');
  assert.deepEqual(s[0].chords, [P(8, '7')]);
  assert.ok(!s.some((x) => x.title === 'Dominante'));
  // Ya acaba en la dominante de la siguiente
  s = t(D, P(2), G, P(7));
  assert.ok(!s.some((x) => x.title === 'Dominante'));
  assert.equal(s[0].title, 'Directo');
  // Tritono: pivote o corte
  s = t(C, P(0), { pc: 6, minor: false }, P(6));
  assert.ok(s.some((x) => x.title === 'Pivote' || x.title === 'Corte'));
  // Nunca más de 3 ni títulos repetidos
  for (let a = 0; a < 12; a++) for (const m of [false, true]) {
    const r = t(C, P(0), { pc: a, minor: m }, P(a, m ? 'm' : ''));
    assert.ok(r.length >= 1 && r.length <= 3);
    assert.equal(new Set(r.map((x) => x.title)).size, r.length);
  }
});

test('afinador: detecta notas de guitarra y bajo con sus cents', async () => {
  const { detectPitch, noteOf, centsFrom, nearestString, TUNINGS } = await import('../js/tuner.js');
  const sr = 48000;
  // Cuerda sintética: fundamental débil y armónicos (como un móvil con un bajo).
  const tone = (f, { fund = 1, n = 8192, noise = 0 } = {}) => {
    const b = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      b[i] = 0.3 * (fund * Math.sin(2 * Math.PI * f * t) + 0.6 * Math.sin(4 * Math.PI * f * t + 0.3) + 0.4 * Math.sin(6 * Math.PI * f * t + 1) + 0.2 * Math.sin(8 * Math.PI * f * t))
        + noise * (Math.random() * 2 - 1);
    }
    return b;
  };
  const check = (f, opts) => {
    const p = detectPitch(tone(f, opts), sr);
    assert.ok(p, `detecta ${f} Hz`);
    assert.ok(Math.abs(centsFrom(p.freq, noteOf(f).midi) - centsFrom(f, noteOf(f).midi)) < 3, `${f} Hz → ${p.freq.toFixed(2)} Hz`);
  };
  for (const f of [82.41, 110, 146.83, 196, 246.94, 329.63, 440, 880]) check(f); // guitarra y agudos
  for (const f of [41.2, 55, 30.87]) check(f, { fund: 0.15 }); // bajo con poca fundamental
  check(110, { noise: 0.05 });
  // La a 445 Hz: unos 20 cents alto
  const p = detectPitch(tone(445), sr);
  const n = noteOf(p.freq);
  assert.equal(n.pc, 9);
  assert.ok(Math.abs(n.cents - 19.6) < 2, `cents ${n.cents}`);
  // Con La = 442 se toma como afinada
  assert.ok(Math.abs(noteOf(442, 442).cents) < 0.01);
  // Silencio
  assert.equal(detectPitch(new Float32Array(8192), sr), null);
  // Cuerda más cercana: 4ª cuerda (Re) de la guitarra aunque esté algo baja
  assert.equal(nearestString(140, TUNINGS[0].strings), 2);
  // 44,1 kHz también
  const b44 = Float32Array.from({ length: 8192 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 196 * i) / 44100));
  assert.ok(Math.abs(detectPitch(b44, 44100).freq - 196) < 0.5);
});
