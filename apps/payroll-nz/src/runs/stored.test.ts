import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBack, written } from './stored.ts';

test('a pay is stored with its whole amounts exactly, and read back as they were', () => {
  const pay = { gross: { minor: 9_007_199_254_740_993n, currency: 'NZD' }, lines: [{ minutes: 0n, name: '12' }], rate: null };
  assert.deepEqual(readBack(written(pay)), pay);
  assert.match(written(pay), /"9007199254740993"/);
});
