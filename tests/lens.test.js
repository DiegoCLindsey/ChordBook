import test from 'node:test';
import assert from 'node:assert/strict';
import { lensMap, lensSupported } from '../js/lens.js';

test('mapa de la lente: neutro en el centro, hacia dentro en los bordes', () => {
  const w = 100, h = 40, px = lensMap(w, h, 20, 10);
  const at = (x, y) => { const i = (y * w + x) * 4; return [px[i], px[i + 1]]; };
  assert.deepEqual(at(50, 20), [128, 128]); // centro: no se mueve
  const [lx] = at(0, 20), [rx] = at(99, 20);
  assert.ok(lx > 200 && rx < 56, `izquierda toma de la derecha y al revés (${lx}, ${rx})`);
  const [, ty] = at(50, 0), [, by] = at(50, 39);
  assert.ok(ty > 200 && by < 56, `arriba y abajo, también hacia dentro (${ty}, ${by})`);
});

const win = ({ brands = [{ brand: 'Chromium' }], fine = true, motion = false } = {}) => ({
  navigator: { userAgentData: { brands } },
  CSS: { supports: () => true },
  matchMedia: (q) => ({ matches: q.includes('pointer: fine') ? fine : q.includes('reduced-motion') ? motion : false }),
});

test('la lente: Chromium (ordenador o móvil) y sin «reducir movimiento»', () => {
  assert.equal(lensSupported(win()), true);
  assert.equal(lensSupported(win({ brands: [] })), false, 'Safari/Firefox no');
  assert.equal(lensSupported(win({ fine: false })), true, 'también en el móvil');
  assert.equal(lensSupported(win({ motion: true })), false);
  assert.equal(lensSupported({ navigator: {} }), false);
});

test('ajustes del cristal por navegador: lo caro, apagado de entrada en los móviles', async () => {
  const { glassOn, lensOn, itemsGlassOn } = await import('../js/lens.js');
  const store = {};
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
  let touch = false;
  globalThis.matchMedia = (q) => ({ matches: q.includes('pointer: coarse') ? touch : false });
  try {
    assert.deepEqual([glassOn(), lensOn(), itemsGlassOn()], [true, true, true], 'ordenador: todo');
    touch = true;
    assert.deepEqual([glassOn(), lensOn(), itemsGlassOn()], [true, false, false], 'móvil: cristal sí; lente y filas, no');
    store['chordbook-lens'] = '1';
    store['chordbook-glass-items'] = '1';
    assert.deepEqual([lensOn(), itemsGlassOn()], [true, true], 'se pueden encender');
  } finally {
    delete globalThis.localStorage;
    delete globalThis.matchMedia;
  }
});

test('OKLCH a sRGB y posterizado del color de un instrumento', async () => {
  const { oklchToRgb, posterFilter } = await import('../js/lens.js');
  assert.deepEqual(oklchToRgb(1, 0, 0), [255, 255, 255]);
  assert.deepEqual(oklchToRgb(0, 0, 0), [0, 0, 0]);
  assert.deepEqual(oklchToRgb(0.82, 0.12, 70), [246, 182, 105]);
  const f = posterFilter('pz-70', 70);
  assert.match(f, /^<filter id="pz-70"/);
  assert.equal(f.match(/tableValues="([^"]+)"/)[1].split(' ').length, 4, 'cuatro niveles');
});
