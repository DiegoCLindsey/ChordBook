import test from 'node:test';
import assert from 'node:assert/strict';
import { pickColor, tintOf, rgbToHsl, hslToRgb } from '../js/tint.js';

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

test('el color de la portada: gana el tono que más pesa, los vivos cuentan más', () => {
  assert.deepEqual(pickColor(pixels([60, [60, 140, 50]], [40, [240, 240, 240]])), [60, 140, 50], 'verde sobre blanco');
  const c = pickColor(pixels([50, [70, 70, 70]], [30, [200, 40, 40]]));
  assert.deepEqual(c, [200, 40, 40], 'un rojo vivo pesa más que un gris algo mayor');
  assert.deepEqual(pickColor(pixels([10, [20, 20, 20]])), [20, 20, 20], 'todo gris: gris');
  assert.equal(pickColor(new Uint8ClampedArray([1, 2, 3, 0])), null, 'transparente: nada');
});

test('el tinte, en luz media', () => {
  const [, s, l] = rgbToHsl(...tintOf([240, 250, 240]).split(' ').map(Number));
  assert.ok(l <= 0.47 && l >= 0.29, 'claro → baja');
  assert.ok(rgbToHsl(...tintOf([5, 5, 30]).split(' ').map(Number))[2] >= 0.29, 'oscuro → sube');
  assert.ok(rgbToHsl(...tintOf([0, 255, 0]).split(' ').map(Number))[1] <= 0.71, 'sin pasarse de saturado');
  assert.equal(tintOf(null), null);
  assert.ok(s <= 1);
});
