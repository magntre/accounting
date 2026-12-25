import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readInput } from './input.ts';

async function* chunks(...parts: Buffer[]) {
  yield* parts;
}

test('input is read whole as UTF-8, and refused when it is not or is too large', async () => {
  const bytes = Buffer.from('Māori');
  assert.equal(await readInput(chunks(bytes.subarray(0, 2), bytes.subarray(2))), 'Māori');
  assert.equal((await readInput(chunks(Buffer.alloc(1024 * 1024)))).length, 1024 * 1024);
  await assert.rejects(readInput(chunks(Buffer.from([0xff]))), /not UTF-8/);
  await assert.rejects(readInput(chunks(Buffer.alloc(1024 * 1024), Buffer.alloc(1))), /larger than/);
});
