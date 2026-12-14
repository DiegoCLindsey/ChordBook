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

test('colores de la canción: acento complementario que se lee y luz del mismo tono', async () => {
  const { songColors, toOklch, contrast, luminance } = await import('../js/tint.js');
  const num = (s) => s.split(' ').map(Number);
  for (const tint of ['53 92 53', '159 0 0', '113 75 0', '95 80 80', '30 63 115']) {
    const c = songColors(tint), h = toOklch(num(tint))[2];
    for (const th of ['dark', 'light']) {
      const acc = num(c[th].acc), glow = num(c[th].glow);
      const card = th === 'dark' ? num(tint).map((x) => x * 0.58 + 18 * 0.42) : num(c.light.tint).map((x, i) => x * 0.6 + [246, 244, 239][i] * 0.4);
      assert.ok(contrast(acc, card) >= (th === 'dark' ? 4.4 : 2.95), `${tint} ${th}: el acento se lee (${contrast(acc, card).toFixed(2)})`);
      const ink = num(c[th].ink);
      assert.ok(contrast(acc, ink) >= Math.max(contrast(acc, [255, 255, 255]), contrast(acc, [13, 13, 16])) - 0.01, `${tint} ${th}: la letra sobre el acento, la que más se lee`);
      const d = Math.abs(((toOklch(acc)[2] - h + 540) % 360) - 180);
      if (toOklch(num(tint))[1] > 0.03 && toOklch(acc)[1] > 0.03) assert.ok(d > 150, `${tint} ${th}: complementario (${d.toFixed(0)}° de 180)`);
      assert.ok(toOklch(glow)[0] > toOklch(num(tint))[0], `${tint} ${th}: la luz, más luminosa que el widget`);
    }
    assert.ok(toOklch(num(c.dark.acc))[0] > toOklch(num(c.light.acc))[0], `${tint}: claro en oscuro, más oscuro en claro`);
    assert.ok(toOklch(num(c.light.acc))[0] > 0.53, `${tint}: en el claro, el acento clarito (${c.light.acc})`);
    // El fondo en el claro: pasteles del color y de su complementario.
    for (const k of ['glow', 'comp']) assert.ok(toOklch(num(c.light[k]))[0] > 0.84, `${tint}: fondo claro, ${k} pastel`);
    // El tinte: el de Spotify en el oscuro; en el claro, el mismo color aclarado (canales + lo mismo).
    assert.equal(c.dark.tint, tint);
    const lt = num(c.light.tint), diff = lt.map((x, i) => x - num(tint)[i]);
    assert.ok(luminance(lt) > 0.5, `${tint}: en el claro, luminoso (${c.light.tint})`);
    assert.ok(diff.every((d, i) => lt[i] === 255 || Math.abs(d - Math.max(...diff)) <= 1), `${tint}: aclarado por igual (${diff})`);
  }
});
