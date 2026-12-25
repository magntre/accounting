import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rowInHand } from './row-in-hand.ts';

test('arrows, Home and End move the row in hand and stop at the ends', () => {
  assert.deepEqual(['ArrowDown', 'ArrowUp', 'Home', 'End'].map((key) => rowInHand(key, 1, 4)), [2, 0, 0, 3]);
  assert.equal(rowInHand('ArrowUp', 0, 4), 0);
  assert.equal(rowInHand('ArrowDown', 3, 4), 3);
  assert.equal(rowInHand('Tab', 1, 4), undefined);
  assert.equal(rowInHand('toString', 1, 4), undefined);
  assert.equal(rowInHand('ArrowDown', 0, 0), undefined);
});
