import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, parseDate } from './dates.ts';

test('accepts real days only', () => {
  assert.equal(parseDate('2028-02-29'), '2028-02-29');
  assert.equal(parseDate('2000-02-29'), '2000-02-29');
  for (const text of ['2100-02-29', '2027-02-29', '2027-13-01', '2027-04-31', '2027-4-1', '2027-04-01T00:00', '']) {
    assert.throws(() => parseDate(text), { code: 'invalid-date' });
  }
});

test('adds days across months and years, and over a clock change weekend', () => {
  assert.equal(addDays(parseDate('2027-12-31'), 1), '2028-01-01');
  assert.equal(addDays(parseDate('2027-03-01'), -1), '2027-02-28');
  assert.equal(addDays(parseDate('2027-09-25'), 2), '2027-09-27');
  assert.throws(() => addDays(parseDate('9999-12-31'), 1), { code: 'invalid-date' });
});
