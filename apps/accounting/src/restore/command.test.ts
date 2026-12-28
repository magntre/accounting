import assert from 'node:assert/strict';
import { test } from 'node:test';
import { otherRelease, runRestore } from './command.ts';

test('what is not a tenant id is refused before any setting is read', async () => {
  const warned: string[] = [];
  const output = { say: () => {}, warn: (line: string) => warned.push(line) };
  const code = await runRestore({ tenant: 'mine', from: 'books.zip' }, {}, output);
  assert.equal(code, 2);
  assert.match(warned.join(), /not a tenant id/);
});

test('a restore by another commit than wrote the export says so', () => {
  assert.equal(otherRelease('a1b2c3', 'd4e5f6'), 'the export was written by commit a1b2c3, and this is commit d4e5f6');
  assert.deepEqual([otherRelease('a1b2c3', 'a1b2c3'), otherRelease(undefined, 'd4e5f6'), otherRelease('a1b2c3', '')], [undefined, undefined, undefined]);
});
