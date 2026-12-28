import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineDate } from './statement.ts';

test('a day with an English month name is read in either format', () => {
  const read = ['29 Dec 2026', '1-jan-2027', '3 SEPTEMBER 2026', '3 Sept 2026'].map((written) => lineDate(written, 'DD/MM/YYYY'));
  assert.deepEqual(read, ['2026-12-29', '2027-01-01', '2026-09-03', '2026-09-03']);
  assert.equal(lineDate('29 Dec 2026', 'YYYY-MM-DD'), '2026-12-29');
  for (const wrong of ['29 Dez 2026', '29 Decem 2026', '31 Feb 2026', 'Dec 29 2026', '29 Dec 26', '29 Dec-2026', '29 Dec 2026 10:00']) assert.equal(lineDate(wrong, 'DD/MM/YYYY'), undefined);
});
