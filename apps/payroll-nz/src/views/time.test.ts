import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTime, showTime } from './time.ts';

test('a time is shown as decimal hours where that is exact, and as hours and minutes where it is not', () => {
  assert.deepEqual([27_000n, 26_460n, 26_400n, 60n, 0n, 26_388n].map(showTime), ['7.5', '7.35', '7:20', '0:01', '0', '7.33']);
});

test('a time is read as hours and minutes or as decimal hours, and never rounded', () => {
  assert.deepEqual(['7:20', '7.5', '.5', '24', '24:00'].map(readTime), [{ seconds: 26_400n }, { seconds: 27_000n }, { seconds: 1_800n }, { seconds: 86_400n }, { seconds: 86_400n }]);
  assert.deepEqual(readTime('7.33'), { near: ['7:19', '7:20'] });
  for (const typed of ['24:01', '24.05', '7:60', '7.333', '-1', '.', 'x']) assert.equal(readTime(typed), undefined, typed);
});
