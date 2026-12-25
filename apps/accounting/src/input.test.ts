import assert from 'node:assert/strict';
import test from 'node:test';
import { readBounded } from './input.ts';

test('input is read no further than the first chunk past the limit', async () => {
  let asked = 0;
  async function* chunks() {
    for (;;) {
      asked += 1;
      yield Buffer.from('abc');
    }
  }
  assert.equal((await readBounded(chunks(), 4)).length, 6);
  assert.equal(asked, 2);
});
