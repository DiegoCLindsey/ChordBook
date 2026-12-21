import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harmOf, stemHas, HARM, stemIndex } from '../js/ai-extract.js';
import { REST } from '../js/stems.js';

test('de qué pistas sale la armonía: las capas sin batería ni voz o, si solo hay voz y resto, el resto', () => {
  const pk = [new Uint8Array(3)], none = [];
  const all = { segs: [{ stems: [pk, pk, pk, pk, pk, pk] }] };
  assert.deepEqual(harmOf(all), HARM);
  assert.deepEqual(HARM.map((i) => ['bass', 'other', 'guitar', 'piano'].includes(['drums', 'bass', 'other', 'vocals', 'guitar', 'piano'][i])), [true, true, true, true]);
  // Sin piano (no se guardó): fuera
  const noPiano = { segs: [{ stems: [pk, pk, pk, pk, pk, none] }] };
  assert.ok(!stemHas(noPiano, stemIndex('piano')) && stemHas(noPiano, stemIndex('guitar')));
  assert.ok(!harmOf(noPiano).includes(stemIndex('piano')));
  // Solo voz y resto
  const vr = { segs: [{ stems: [none, none, none, pk, none, none] }], rest: { segs: [{ stems: [pk] }] } };
  assert.ok(stemHas(vr, REST.i));
  assert.deepEqual(harmOf(vr), [REST.i]);
});
