import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runRestore } from './command.ts';

test('what is not a tenant id is refused before any setting is read', async () => {
  const warned: string[] = [];
  const output = { say: () => {}, warn: (line: string) => warned.push(line) };
  const code = await runRestore({ tenant: 'mine', from: 'books.zip' }, {}, output);
  assert.equal(code, 2);
  assert.match(warned.join(), /not a tenant id/);
});
