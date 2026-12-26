import assert from 'node:assert/strict';
import { test } from 'node:test';
import { occurrences } from './repeat-dates.ts';
import { readRepeat } from './repeats.ts';

const monthEnd = { day: 31, everyMonths: 1, first: '2027-11-15', last: null };

test('a day past the end of a month is its last day, and only days up to the one asked are due', () => {
  assert.deepEqual(occurrences(monthEnd, monthEnd.first, '2028-03-30'), ['2027-11-30', '2027-12-31', '2028-01-31', '2028-02-29']);
  assert.deepEqual(occurrences(monthEnd, '2028-01-01', '2028-01-31'), ['2028-01-31']);
  assert.deepEqual(occurrences(monthEnd, monthEnd.first, '2027-11-29'), []);
});

test('it counts every n months from the month of the first date, not before it and not after the last', () => {
  const quarterly = { day: 5, everyMonths: 3, first: '2027-01-20', last: '2027-10-05' };
  assert.deepEqual(occurrences(quarterly, quarterly.first, '2030-01-01'), ['2027-04-05', '2027-07-05', '2027-10-05']);
});

test('a repeating bill needs a supplier, a currency, a line, a schedule that can be, and takes no number', () => {
  const given = { supplier: 'Example Supplier', currency: 'NZD', lines: [{ account: '400', amount: '100' }], day: 1, everyMonths: 1, first: '2027-01-01' };
  const read = readRepeat({ ...given, number: 'B-1' });
  assert.deepEqual([read?.last, read?.dueDays, read && 'number' in read], [null, null, false]);
  for (const wrong of [
    { supplier: null },
    { currency: null },
    { lines: [] },
    { day: 32 },
    { everyMonths: 0 },
    { first: '2027-02-30' },
    { last: '2026-12-31' },
    { dueDays: -1 },
  ]) {
    assert.equal(readRepeat({ ...given, ...wrong }), undefined, JSON.stringify(wrong));
  }
});
