import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../database/database.ts';
import { addFile, cleanName, maxFileBytes, mediaTypeOf } from './store.ts';

test('the first bytes decide the type of a file, not its name', () => {
  assert.equal(mediaTypeOf(Buffer.from('%PDF-1.7\n')), 'application/pdf');
  assert.equal(mediaTypeOf(Buffer.from([0xff, 0xd8, 0xff, 0xe1])), 'image/jpeg');
  assert.equal(mediaTypeOf(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  for (const other of ['<svg/>', 'PK\u0003\u0004', 'date,amount', ' %PDF-'])
    assert.equal(mediaTypeOf(Buffer.from(other)), undefined);
});

test('a name keeps no path, control or direction character, and is never empty', () => {
  assert.equal(cleanName('C:\\scans/receipt.pdf'), 'receipt.pdf');
  assert.equal(cleanName('in\u202Efdp\r\n\u0000.exe '), 'infdp.exe');
  assert.equal(cleanName('folder/'), 'file');
  assert.equal([...cleanName('\u{1F9FE}'.repeat(300))].length, 200);
});

test('a file may be 20 MiB and no more', async () => {
  const database = { withTenant: async () => ({ id: 'kept', added: true }) } as unknown as Database;
  const add = (length: number) => {
    const content = Buffer.alloc(length);
    content.write('%PDF-');
    return addFile(database, 'tenant', { name: 'a.pdf', content }, 2 * maxFileBytes, { by: { operator: 'Olive' }, now: new Date() });
  };
  assert.deepEqual(await add(maxFileBytes), { id: 'kept', added: true });
  assert.deepEqual(await add(maxFileBytes + 1), { refused: 'FILE_TOO_LARGE' });
});
