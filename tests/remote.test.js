import test from 'node:test';
import assert from 'node:assert/strict';
import { pickTarget, sendTargets, deviceInfo, deviceWhere, deviceLabel, cleanLabel, estPos, isAlive, otherDevices, cmdDue, liveChanged, GONE, CMD_TTL } from '../js/remote.js';

test('qué dispositivo es: móvil, tableta u ordenador, con navegador y sistema', () => {
  assert.deepEqual(deviceInfo({ ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36', mobile: true }), { kind: 'phone', name: 'Móvil · Chrome en Android' });
  assert.deepEqual(deviceInfo({ ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36 Edg/130' }), { kind: 'desktop', name: 'Ordenador · Edge en Windows' });
  assert.deepEqual(deviceInfo({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605 Version/17 Safari/605.1', platform: 'MacIntel', touch: 5 }), { kind: 'tablet', name: 'Tableta · Safari en iPad' });
  assert.deepEqual(deviceInfo({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605 Version/17 Mobile/15E Safari/604.1' }), { kind: 'phone', name: 'Móvil · Safari en iPhone' });
  assert.equal(deviceInfo({}).name, 'Ordenador');
  // Chrome del móvil con «Sitio de ordenador»: dice Linux, pero se toca con el dedo y no hay ratón
  const desk = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36';
  assert.equal(deviceInfo({ ua: desk, touch: 5, coarse: true, fine: false, screenMin: 412 }).kind, 'phone');
  assert.equal(deviceInfo({ ua: desk, touch: 5, coarse: true, fine: false, screenMin: 800 }).kind, 'tablet');
  assert.equal(deviceInfo({ ua: desk, touch: 10, coarse: true, fine: true, screenMin: 1080 }).kind, 'desktop'); // portátil táctil
  assert.equal(deviceInfo({ ua: desk }).kind, 'desktop');
  assert.deepEqual(['phone', 'tablet', 'desktop', undefined].map(deviceWhere), ['el móvil', 'la tableta', 'el ordenador', 'el ordenador']);
});

test('nombre del dispositivo: el puesto (o el modelo) y, si no, «el móvil»', () => {
  assert.equal(deviceLabel({ kind: 'phone', label: '  Pixel   de Diego ' }), 'Pixel de Diego');
  assert.equal(deviceLabel({ kind: 'phone', label: '' }), 'el móvil');
  assert.equal(deviceLabel({ kind: 'desktop' }), 'el ordenador');
  assert.equal(cleanLabel('x'.repeat(60)).length, 40);
});

test('posición estimada: si suena, cuenta el tiempo; sin pasarse del final', () => {
  const now = 1_000_000;
  assert.equal(estPos({ st: 'paused', pos: 42, at: now - 10000 }, now), 42);
  assert.equal(estPos({ st: 'playing', pos: 42, at: now - 10000 }, now), 52);
  assert.equal(estPos({ st: 'playing', pos: 42, at: now - 10000, dur: 45 }, now), 45);
  assert.equal(estPos({ st: 'playing', pos: 42, at: now + 5000 }, now), 42); // reloj adelantado
});

test('otros dispositivos: vivos, con canción, lo que suena primero', () => {
  const now = 10_000_000;
  const list = [
    { id: 'yo', st: 'playing', song: 'a', at: now },
    { id: 'pc', st: 'paused', song: 'b', at: now - 1000 },
    { id: 'movil', st: 'playing', song: 'c', at: now - 5000 },
    { id: 'viejo', st: 'playing', song: 'd', at: now - GONE - 1 },
    { id: 'ido', st: 'gone', song: 'e', at: now },
    { id: 'vacio', st: 'idle', at: now },
  ];
  assert.deepEqual(otherDevices(list, 'yo', now).map((d) => d.id), ['movil', 'pc']);
  assert.equal(isAlive(null), false);
});

test('órdenes: solo las mías, nuevas, conocidas y recientes', () => {
  const now = 5_000_000;
  const c = { id: 'x1', to: 'yo', op: 'pause', at: now - 1000 };
  assert.equal(cmdDue(c, 'yo', null, now), true);
  assert.equal(cmdDue(c, 'otro', null, now), false);
  assert.equal(cmdDue(c, 'yo', 'x1', now), false);
  assert.equal(cmdDue({ ...c, op: 'borrar' }, 'yo', null, now), false);
  assert.equal(cmdDue({ ...c, at: now - CMD_TTL - 1 }, 'yo', null, now), false);
  assert.equal(cmdDue(null, 'yo', null, now), false);
});

test('cuándo publicar: cambios de estado o de canción, o un salto en la posición', () => {
  const now = 2_000_000;
  const prev = { st: 'playing', song: 'a', audio: 'spotify:1', src: null, title: 'A', name: 'PC', pos: 10, at: now - 5000 };
  assert.equal(liveChanged(null, prev, now), true);
  assert.equal(liveChanged(prev, { ...prev, pos: 15 }, now), false);
  assert.equal(liveChanged(prev, { ...prev, pos: 60 }, now), true);
  assert.equal(liveChanged(prev, { ...prev, pos: 15, st: 'paused' }, now), true);
  assert.equal(liveChanged(prev, { ...prev, pos: 15, song: 'b' }, now), true);
  assert.equal(liveChanged(prev, { ...prev, pos: 15, label: 'Pixel' }, now), true);
});

test('«Seguir en…»: los otros que están ahí (también sin nada sonando), por nombre', () => {
  const now = 10_000_000;
  const list = [
    { id: 'yo', st: 'playing', kind: 'desktop', at: now },
    { id: 'm', st: 'idle', kind: 'phone', label: 'Pixel', at: now - 1000 },
    { id: 't', st: 'paused', kind: 'tablet', song: 'a', at: now },
    { id: 'v', st: 'idle', kind: 'phone', at: now - GONE - 1 },
    { id: 'g', st: 'gone', kind: 'phone', at: now },
  ];
  assert.deepEqual(sendTargets(list, 'yo', now).map((d) => d.id), ['t', 'm']); // «la tableta» < «Pixel»
  assert.equal(cmdDue({ id: 'k', to: 'yo', op: 'take', at: now }, 'yo', null, now), true);
});

test('qué dispositivo manejan los botones de aquí: el que suena, o el que se tocó después', () => {
  const now = 50_000_000;
  const pc = { id: 'pc', st: 'paused', song: 'a', since: now - 60000, at: now };
  const mv = { id: 'mv', st: 'playing', song: 'b', since: now - 90000, at: now };
  assert.equal(pickTarget([pc, mv], 'yo', { playing: true }, now), null, 'si aquí suena, los botones son de aquí');
  assert.equal(pickTarget([pc, mv], 'yo', { since: now - 1000 }, now)?.id, 'mv', 'otro suena: ese');
  assert.equal(pickTarget([pc], 'yo', { since: now - 1000 }, now), null, 'aquí se tocó después: los de aquí');
  assert.equal(pickTarget([pc], 'yo', { since: now - 120000 }, now)?.id, 'pc', 'allí se tocó después: ese');
  assert.equal(pickTarget([pc], 'yo', {}, now)?.id, 'pc', 'sin nada aquí: el que haya');
});

test('reproductor de la cuenta: manda quien lo tiene mientras suena y da señales', async () => {
  const { holds, elsewhere, GONE } = await import('../js/remote.js');
  const now = 1_000_000_000;
  const doc = { st: 'playing', dev: 'pc', at: now - 1000, song: 's1' };
  assert.equal(holds(doc, now), true);
  assert.equal(elsewhere(doc, 'movil', now), doc, 'en el móvil: suena en el ordenador');
  assert.equal(elsewhere(doc, 'pc', now), null, 'en el ordenador: es suyo');
  assert.equal(elsewhere({ ...doc, st: 'paused' }, 'movil', now), null, 'en pausa: el primero que lo toque se lo queda');
  assert.equal(elsewhere({ ...doc, at: now - GONE - 1 }, 'movil', now), null, 'sin señales: se da por ido');
  assert.equal(elsewhere(null, 'movil', now), null);
});
