import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitMinutes } from './waits.ts';

test('the fifth wrong code in a row waits 1 minute, then 5, then 15, then never more than 60', () => {
  assert.deepEqual([1, 4, 5, 6, 7, 8, 9, 100].map(waitMinutes), [0, 0, 1, 5, 15, 60, 60, 60]);
});
