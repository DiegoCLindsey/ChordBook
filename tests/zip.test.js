import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createZip, readZip, crc32, isZip } from '../js/zip.js';

test('crc32 conocido', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('crea y lee un zip con nombres con tildes, comprimidos y sin comprimir', async () => {
  const long = '[G]Hola mun[D]do\n'.repeat(200);
  const blob = await createZip([
    { name: 'chordbook.json', data: '{"a":1}' },
    { name: 'canciones/Canción ñ.cho', data: long },
  ]);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.ok(isZip(bytes));
  assert.ok(bytes.length < long.length, 'se comprime');
  const files = await readZip(bytes);
  assert.deepEqual(files.map((f) => f.name), ['chordbook.json', 'canciones/Canción ñ.cho']);
  assert.equal(files[0].text(), '{"a":1}');
  assert.equal(files[1].text(), long);
});

test('el zip lo entienden otras herramientas, y se leen zips de otras herramientas', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cbzip-'));
  const blob = await createZip([{ name: 'a/Ñandú.txt', data: 'hola '.repeat(50) }]);
  writeFileSync(join(dir, 'x.zip'), new Uint8Array(await blob.arrayBuffer()));
  const py = (code) => execFileSync('python3', ['-c', code, dir], { encoding: 'utf8' });
  assert.equal(py('import zipfile,sys,os; z=zipfile.ZipFile(os.path.join(sys.argv[1],"x.zip")); print(z.testzip(), z.namelist()[0], len(z.read(z.namelist()[0])))').trim(), 'None a/Ñandú.txt 250');
  py('import zipfile,sys,os\nwith zipfile.ZipFile(os.path.join(sys.argv[1],"y.zip"),"w",zipfile.ZIP_DEFLATED) as z:\n  z.writestr("dir/", "")\n  z.writestr("dir/canción.cho", "[C]la "*100)\n  z.writestr("plano.txt", "x", compress_type=zipfile.ZIP_STORED)');
  const files = await readZip(readFileSync(join(dir, 'y.zip')));
  assert.deepEqual(files.map((f) => f.name), ['dir/canción.cho', 'plano.txt']);
  assert.equal(files[0].text(), '[C]la '.repeat(100));
});

test('rechaza lo que no es zip', async () => {
  await assert.rejects(readZip(new TextEncoder().encode('no soy un zip')), /no es un .zip/);
});
