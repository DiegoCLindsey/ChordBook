import { test } from 'node:test';
import assert from 'node:assert/strict';
import { silentWav, mediaKeys } from '../js/car.js';

test('el silencio: un WAV válido, todo a cero (128 en 8 bits)', async () => {
  const url = silentWav(1);
  const b = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const s = (o, n) => String.fromCharCode(...b.slice(o, o + n));
  assert.equal(s(0, 4), 'RIFF');
  assert.equal(s(8, 4), 'WAVE');
  assert.equal(s(36, 4), 'data');
  assert.equal(b.length, 44 + 8000);
  assert.ok(b.slice(44).every((x) => x === 128));
});

test('sin Media Session (otro navegador): no hace nada', () => {
  const k = mediaKeys({ info: () => ({ song: 'x', playing: true }), act() {} });
  assert.doesNotThrow(() => k.update());
});
