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

test('la lente: solo Chromium de ordenador y sin «reducir movimiento»', () => {
  assert.equal(lensSupported(win()), true);
  assert.equal(lensSupported(win({ brands: [] })), false, 'Safari/Firefox no');
  assert.equal(lensSupported(win({ fine: false })), false, 'táctil no (aunque pida sitio de ordenador)');
  assert.equal(lensSupported(win({ motion: true })), false);
  assert.equal(lensSupported({ navigator: {} }), false);
});
