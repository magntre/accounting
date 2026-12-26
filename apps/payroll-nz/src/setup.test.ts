import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './setup.ts';

test('a name that is empty, too long or more than one line is refused before the database', async () => {
  for (const name of ['', '   ', 'x'.repeat(101), 'two\nlines', 'a\u0000b']) {
    const result = await setup({} as never, '7b0c9a10-3c1e-4f43-9a3e-0d7b0a4f2c11', 'UTC', name);
    assert.deepEqual(result, { refused: ['the name is 1 to 100 characters on one line'] }, JSON.stringify(name));
  }
});
