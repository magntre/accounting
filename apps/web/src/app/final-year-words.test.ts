import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finalWords } from './final-year-words.ts';

test('a date up to the latest final day is warned about, a later one or none is not', () => {
  const said = 'The year to 31 Mar 2026 is marked final. Booking on this date changes its figures.';
  assert.equal(finalWords('2026-03-31', '2026-03-31'), said);
  assert.equal(finalWords('2024-12-01', '2026-03-31'), said);
  assert.equal(finalWords('2026-04-01', '2026-03-31'), '');
  assert.equal(finalWords('', '2026-03-31'), '');
  assert.equal(finalWords('2026-03-31', null), '');
});
