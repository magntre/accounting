import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, addMonths, addYears, daysFromTo, parseDate } from './dates.ts';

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

test('a year before 29 February is 28 February, and a span counts both ends', () => {
  assert.equal(addYears(parseDate('2028-02-29'), -1), '2027-02-28');
  assert.equal(addYears(parseDate('2028-03-31'), -1), '2027-03-31');
  assert.equal(addYears(parseDate('2104-02-29'), -4), '2100-02-28');
  assert.equal(addYears(parseDate('2004-02-29'), -4), '2000-02-29');
  assert.equal(daysFromTo(parseDate('2027-04-01'), parseDate('2028-03-31')), 366);
});

test('months are added to the last day of a shorter month at most', () => {
  const after = (date: string, months: number) => addMonths(parseDate(date), months);
  assert.equal(after('2026-08-31', 6), '2027-02-28');
  assert.equal(after('2027-03-31', 1), '2027-04-30');
  assert.equal(after('2027-11-15', 2), '2028-01-15');
  assert.equal(after('2027-01-31', -2), '2026-11-30');
});
