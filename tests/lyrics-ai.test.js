import { test } from 'node:test';
import assert from 'node:assert/strict';
import { melFilters, logMel, WhisperTokens, timestampRules, dtw, tokenStarts, toWords, splitLines, lyricsText, parseLyrics, buildSong, transcribe, repetitive, WIN_FRAMES } from '../js/lyrics-ai.js';

// Un tokenizador de juguete: unas palabras (con «Ġ» = espacio delante) y los especiales de Whisper
const words = ['Ġhola', 'Ġmundo', ',', 'Ġqué', 'Ġtal'];
const vocab = Object.fromEntries(words.map((w, i) => [w, i]));
// «qué»: la é en bytes de GPT-2 (Ã ©)
vocab['ĠquÃ©'] = 3; delete vocab['Ġqué'];
const EOT = 10;
const added = ['<|endoftext|>', '<|startoftranscript|>', '<|en|>', '<|es|>', '<|translate|>', '<|transcribe|>', '<|startoflm|>', '<|startofprev|>', '<|nospeech|>', '<|notimestamps|>']
  .map((content, k) => ({ id: EOT + k, content }));
const T = new WhisperTokens({ model: { vocab }, added_tokens: added });
const TS = T.ts0;
const V = TS + 1501;

test('mel: filtros como los de Slaney y silencio plano', () => {
  const fb = melFilters(80);
  assert.equal(fb.length, 80);
  assert.equal(fb[0].length, 201);
  // Cada filtro es un triángulo con área ≈ 2/(ancho) · ancho/2 · alto… al menos no vacío y no negativo
  for (const f of fb) assert.ok(f.some((v) => v > 0) && f.every((v) => v >= 0));
  const m = logMel(new Float32Array(16000));
  assert.equal(m.length, 80 * WIN_FRAMES);
  assert.ok(m.every((v) => Math.abs(v - m[0]) < 1e-6), 'silencio: todo igual');
});

test('mel: un tono de 1 kHz cae en su banda', () => {
  const x = new Float32Array(16000 * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 16000);
  const m = logMel(x), t = 50;
  let best = 0;
  for (let k = 0; k < 80; k++) if (m[k * WIN_FRAMES + t] > m[best * WIN_FRAMES + t]) best = k;
  const fb = melFilters(80);
  let peak = 0;
  for (let k = 0; k < 201; k++) if (fb[best][k] > fb[best][peak]) peak = k;
  assert.ok(Math.abs(peak * 40 - 1000) <= 80, `banda ${best} con pico en ${peak * 40} Hz`);
});

test('tokens: bytes (acentos) y especiales', () => {
  assert.equal(T.decode([0, 1, 2, 3, 4]), ' hola mundo, qué tal');
  assert.equal(T.decode([T.sot, TS, 0, TS + 5]), ' hola');
  assert.equal(T.lang('es'), 13);
  assert.equal(T.noSpeech, 18);
  assert.deepEqual(T.langs.map(([s]) => s), ['<|en|>', '<|es|>']);
});

test('reglas de los tiempos', () => {
  const L = (f) => Float32Array.from({ length: V }, (_, i) => f(i));
  // Al empezar: solo tiempos, y no más allá de 1 s
  let r = timestampRules(L(() => 0), [], T);
  assert.equal(r[0], -Infinity);
  assert.ok(r[TS] > -Infinity && r[TS + 50] > -Infinity && r[TS + 51] === -Infinity);
  // Tras texto y un tiempo: otro tiempo o el final, no texto
  r = timestampRules(L((i) => (i === EOT ? 10 : 0)), [TS, 0, TS + 10], T);
  assert.equal(r[0], -Infinity);
  assert.ok(r[EOT] > -Infinity && r[TS + 10] > -Infinity && r[TS + 9] === -Infinity);
  // Tras dos tiempos: texto
  r = timestampRules(L(() => 0), [TS, 0, TS + 10, TS + 10], T);
  assert.equal(r[TS + 20], -Infinity);
  assert.ok(r[1] > -Infinity);
  // Si un tiempo es mucho más probable, nada de texto
  r = timestampRules(L((i) => (i >= TS ? 5 : 0)), [TS, 0], T);
  assert.equal(r[1], -Infinity);
});

test('DTW: la diagonal', () => {
  const N = 3, M = 6, cost = new Float32Array(N * M).fill(1);
  for (let i = 0; i < N; i++) { cost[i * M + 2 * i] = 0; cost[i * M + 2 * i + 1] = 0; }
  const [ti, tj] = dtw(cost, N, M);
  assert.deepEqual(ti, [0, 0, 1, 1, 2, 2]);
  assert.deepEqual(tj, [0, 1, 2, 3, 4, 5]);
});

test('tiempos por token, de la atención', () => {
  // 3 filas que miran a 0–0,4 s, 0,4–1 s y 1–1,6 s
  const a = new Float32Array(3 * 1500);
  const span = [[0, 20], [20, 50], [50, 80]];
  span.forEach(([s, e], i) => { for (let j = s; j < e; j++) a[i * 1500 + j] = 1; });
  const st = tokenStarts([a, a], 3, 80);
  assert.deepEqual(Array.from(st).map((x) => +x.toFixed(2)), [0, 0.4, 1, 1.6]);
});

test('palabras: juntan tokens y la puntuación va con la anterior', () => {
  const w = toWords(T, [0, 1, 2, 3], [0, 0.5, 1, 1.1, 1.5]);
  assert.deepEqual(w, [{ w: 'hola', t: 0, e: 0.5 }, { w: 'mundo,', t: 0.5, e: 1.1 }, { w: 'qué', t: 1.1, e: 1.5 }]);
});

test('líneas: se parten por huecos y por largo', () => {
  const W = (s, t0, d = 0.3) => s.split(' ').map((w, i) => ({ w, t: t0 + i * d, e: t0 + i * d + d * 0.9 }));
  const seg = { t: 0, e: 10, text: '', words: [...W('uno dos tres', 0), ...W('cuatro cinco', 3)] };
  const l = splitLines([seg]);
  assert.deepEqual(l.map((x) => x.text), ['uno dos tres', 'cuatro cinco']);
  const long = splitLines([{ t: 0, e: 9, words: W('a b c d e f g h i j k l', 0) }], { maxWords: 6 });
  assert.equal(long.length, 2);
  assert.equal(lyricsText(l), '0:00.0  uno dos tres\n0:03.0  cuatro cinco');
});

test('letra corregida: lo igual conserva las palabras; lo cambiado se reparte', () => {
  const orig = [{ t: 1, e: 2, text: 'hola mundo', words: [{ w: 'hola', t: 1, e: 1.4 }, { w: 'mundo', t: 1.5, e: 2 }] }, { t: 5, e: 6, text: 'adiós', words: [{ w: 'adiós', t: 5, e: 6 }] }];
  const r = parseLyrics('0:01.0 hola mundo\n0:05.0 adiós amigo\nesto no', orig);
  assert.deepEqual(r.errors, [3]);
  assert.equal(r.lines[0], orig[0]);
  assert.deepEqual(r.lines[1].words.map((w) => [w.w, w.t]), [['adiós', 5], ['amigo', 5.5]]);
});

test('canción: acordes en su palabra, dentro de la palabra y sin letra', () => {
  const lines = [
    { t: 4, e: 6, text: 'Hola mundo', words: [{ w: 'Hola', t: 4, e: 4.5 }, { w: 'mundo', t: 5, e: 6 }] },
    { t: 6.2, e: 8, text: 'qué tal', words: [{ w: 'qué', t: 6.2, e: 7 }, { w: 'tal', t: 7.2, e: 8 }] },
    { t: 20, e: 22, text: 'adiós', words: [{ w: 'adiós', t: 20, e: 22 }] },
  ];
  const ev = [[0, 2, 0, ''], [2, 2, 9, 'm'], [4, 1.5, 5, ''], [5.6, 1, 7, ''], [7.3, 1, 0, ''], [12, 4, 9, 'm'], [16, 4, 5, '', 9], [20, 2, 7, '7']];
  const N = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const name = (e) => `${N[e[2]]}${e[3]}${Number.isInteger(e[4]) ? `/${N[e[4]]}` : ''}`;
  assert.equal(buildSong(lines, ev, name), '[C] [Am]\n\n[F]Hola mun[G]do\n[G]qué [C]tal\n\n[Am] [F/A]\n\n[G7]adiós\n');
});

test('no repetirse: detecta los bucles', () => {
  assert.equal(repetitive('la la la la la la la la la la la la'), true);
  assert.equal(repetitive('hola qué tal estás hoy por la mañana amigo mío'), false);
});

test('transcribir: el bucle de ventanas con un modelo de mentira', async () => {
  // Dice «hola mundo» entre 0,5 y 1,5 s de cada ventana con voz; la atención sigue el texto
  const x = new Float32Array(16000 * 40);
  for (let i = 0; i < 16000 * 3; i++) x[i] = 0.3 * Math.sin(i / 5);
  for (let i = 16000 * 31; i < 16000 * 34; i++) x[i] = 0.3 * Math.sin(i / 5);
  const script = [TS + 25, 0, 1, TS + 75, EOT];
  let encoded = 0;
  const m = {
    T, nMels: 80, heads: [[0, 0]], suppress: [],
    async encode() { encoded++; return {}; },
    async start() {
      let n = 0;
      return {
        async step(ids) {
          const out = ids.map((id, i) => {
            const row = new Float32Array(1500), pos = n + i; // posición en la secuencia
            const span = pos <= 2 ? [0, 25] : pos === 3 ? [0, 25] : pos === 4 ? [25, 50] : [50, 75];
            for (let j = span[0]; j < span[1]; j++) row[j] = 1;
            return row;
          });
          n += ids.length;
          const logits = new Float32Array(V).fill(-10);
          if (n === 1) logits[T.lang('es')] = 5; // el idioma
          else logits[script[n - 3]] = 10;
          const att = new Float32Array(ids.length * 1500);
          out.forEach((r, i) => att.set(r, i * 1500));
          return { logits, att: [att] };
        },
      };
    },
  };
  const r = await transcribe(x, m);
  assert.equal(r.lang, 'es');
  assert.equal(encoded, 2, 'dos ventanas (se salta el silencio)');
  assert.equal(r.segs.length, 2);
  assert.equal(r.segs[0].text, 'hola mundo');
  assert.deepEqual(r.segs[0].words.map((w) => w.w), ['hola', 'mundo']);
  assert.ok(r.segs[1].t > 30 && r.segs[1].t < 32, `segunda en ${r.segs[1].t}`);
});

test('canción: el minuto de cada línea', () => {
  const lines = [{ t: 4, e: 5, text: 'hola', words: [{ w: 'hola', t: 4, e: 5 }] }];
  const times = [];
  const txt = buildSong(lines, [[0, 4, 0, ''], [4, 2, 7, '']], (e) => ['C', '', '', '', '', '', '', 'G'][e[2]], { times });
  assert.equal(txt, '[C]\n\n[G]hola\n');
  assert.deepEqual(times, [0, null, 4]);
});

test('una canción sin letra: los acordes de cuatro en cuatro, y cada cuatro líneas una en blanco', () => {
  const NM = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const prog = [0, 9, 5, 7];
  const ev = Array.from({ length: 20 }, (_, i) => [i * 2, 2, prog[i % 4], i % 4 === 3 ? '7' : i % 4 === 1 ? 'm' : '']);
  const times = [];
  const txt = buildSong([], ev, (e) => NM[e[2]] + e[3], { times });
  const rows = txt.trimEnd().split('\n');
  assert.equal(rows[0], '[C] [Am] [F] [G7]');
  assert.deepEqual(rows.map((r) => r === ''), [false, false, false, false, true, false]);
  assert.deepEqual(times.filter((t) => t != null), [0, 8, 16, 24, 32]);
  // El mismo acorde seguido, una vez
  assert.equal(buildSong([], [[0, 2, 0, ''], [2, 2, 0, ''], [4, 2, 7, '']], (e) => NM[e[2]]), '[C] [G]\n');
});
