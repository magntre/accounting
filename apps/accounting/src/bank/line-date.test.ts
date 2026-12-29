import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineDate } from './statement.ts';

test('a day with an English month name is read in either format', () => {
  const read = ['29 Dec 2026', '1-jan-2027', '3 SEPTEMBER 2026', '3 Sept 2026'].map((written) => lineDate(written, 'DD/MM/YYYY'));
  assert.deepEqual(read, ['2026-12-29', '2027-01-01', '2026-09-03', '2026-09-03']);
  assert.equal(lineDate('29 Dec 2026', 'YYYY-MM-DD'), '2026-12-29');
  for (const wrong of ['29 Dez 2026', '29 Decem 2026', '31 Feb 2026', 'Dec 29 2026', '29 Dec 26', '29 Dec-2026', '29 Dec 2026 10:00']) assert.equal(lineDate(wrong, 'DD/MM/YYYY'), undefined);
});

test('year first or day first is read with any one of three separators, and month first only when named', () => {
  const read = (format: 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD', ...written: string[]) => written.map((each) => lineDate(each, format));
  assert.deepEqual(read('YYYY-MM-DD', '2026/12/29', '2026.1.5', '2026-12-29'), ['2026-12-29', '2026-01-05', '2026-12-29']);
  assert.deepEqual(read('DD/MM/YYYY', '29-12-2026', '5.1.2026'), ['2026-12-29', '2026-01-05']);
  assert.deepEqual(read('MM/DD/YYYY', '12/29/2026', '29/12/2026'), ['2026-12-29', undefined]);
  for (const wrong of ['2026/12-29', '29/12/2026', '26-12-29', '2026/13/01', '2026-02-31']) assert.equal(lineDate(wrong, 'YYYY-MM-DD'), undefined);
});
