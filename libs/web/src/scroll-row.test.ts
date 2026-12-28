import assert from 'node:assert/strict';
import { test } from 'node:test';
import { faded, shownAt } from './scroll-row.ts';

const phone = { at: 0, width: 390, total: 1000 };

test('a page already in view does not move the row', () => {
  assert.equal(shownAt(phone, 100, 80, 40), 0);
  assert.equal(shownAt({ ...phone, at: 200 }, 300, 80, 40), 200);
});

test('a page out of view or under a faded edge is brought to the middle, never past an end', () => {
  assert.equal(shownAt(phone, 500, 90, 40), 350);
  assert.equal(shownAt(phone, 330, 50, 40), 160);
  assert.equal(shownAt(phone, 940, 60, 40), 610);
  assert.equal(shownAt({ ...phone, at: 610 }, 12, 80, 40), 0);
});

test('only the side with more beyond it is faded', () => {
  assert.deepEqual(faded(phone, 40), [0, 40]);
  assert.deepEqual(faded({ ...phone, at: 300 }, 40), [40, 40]);
  assert.deepEqual(faded({ ...phone, at: 609.5 }, 40), [40, 0]);
  assert.deepEqual(faded({ at: 0, width: 390, total: 390 }, 40), [0, 0]);
});
