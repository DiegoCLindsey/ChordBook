import test from 'node:test';
import assert from 'node:assert/strict';
import { pickColor, tintOf, rgbToHsl, hslToRgb, luminance } from '../js/tint.js';

const pixels = (...groups) => {
  const out = [];
  for (const [n, rgb] of groups) for (let i = 0; i < n; i++) out.push(...rgb, 255);
  return new Uint8ClampedArray(out);
};

test('HSL de ida y vuelta', () => {
  for (const c of [[200, 40, 40], [30, 160, 90], [12, 12, 12], [250, 250, 250]]) {
    assert.deepEqual(hslToRgb(...rgbToHsl(...c)).map((x, i) => Math.abs(x - c[i]) <= 1), [true, true, true]);
  }
});

test('el color de la portada: si hay algo vivo, el más saturado aunque sea poco', () => {
  // Portada blanca y gris con unos titulares rojos (como la de Edurne): el rojo
  assert.deepEqual(pickColor(pixels([300, [240, 240, 235]], [200, [120, 115, 110]], [20, [200, 30, 30]])), [200, 30, 30]);
  // Piel (algo viva) y una franja dorada (muy viva): el dorado
  assert.deepEqual(pickColor(pixels([300, [218, 172, 133]], [20, [230, 190, 40]])), [230, 190, 40]);
  // Nada vivo (hierba apagada sobre blanco, como la de Beth): el que más hay, sin blancos
  assert.deepEqual(pickColor(pixels([200, [250, 250, 250]], [120, [79, 124, 80]], [60, [143, 120, 88]])), [79, 124, 80]);
  assert.deepEqual(pickColor(pixels([10, [20, 20, 20]])), [20, 20, 20], 'todo casi negro: ese');
  assert.equal(pickColor(new Uint8ClampedArray([1, 2, 3, 0])), null, 'transparente: nada');
});

test('el tinte, a la oscuridad del widget de Spotify (sumando o restando lo mismo a los tres)', () => {
  const near = (a, b) => a.split(' ').map(Number).every((x, i) => Math.abs(x - b[i]) <= 6);
  // Comparado con capturas del widget
  assert.ok(near(tintOf([79, 124, 80]), [53, 92, 53]), 'Beth: ' + tintOf([79, 124, 80]));
  assert.ok(near(tintOf([230, 190, 60]), [113, 75, 0]), 'Silencio: ' + tintOf([230, 190, 60]));
  assert.ok(near(tintOf([117, 107, 103]), [95, 80, 80]) || near(tintOf([117, 107, 103]), [91, 81, 77]), 'Sin mirar atrás: ' + tintOf([117, 107, 103]));
  for (const c of [[255, 255, 255], [0, 0, 0], [10, 200, 30]]) {
    assert.ok(Math.abs(luminance(tintOf(c).split(' ').map(Number)) - 0.087) < 0.006, `siempre igual de oscuro (${c})`);
  }
  assert.equal(tintOf(null), null);
});
