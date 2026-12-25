import assert from 'node:assert/strict';
import test from 'node:test';
import { readRateFile } from './rate-file.ts';

const read = (...rows: string[]) =>
  readRateFile(Buffer.from(['date,currency,quote,rate,source', ...rows, ''].join('\n')), '2026-03-31');

const codes = (...rows: string[]) => {
  const result = read(...rows);
  return 'refused' in result ? result.refused.map(({ code, row }) => [code, row]) : [];
};

test('rows keep the rate as the source prints it', () => {
  const result = read('2026-03-02,USD,foreign_per_home,0.6000,"a bank, daily"', '2026-03-02,EUR,home_per_foreign,1.9,typed');
  assert.deepEqual(result, {
    rates: [
      { row: 2, date: '2026-03-02', currency: 'USD', quote: 'foreign_per_home', quoted: '0.6000', source: 'a bank, daily' },
      { row: 3, date: '2026-03-02', currency: 'EUR', quote: 'home_per_foreign', quoted: '1.9', source: 'typed' },
    ],
  });
});

test('every wrong field is named', () => {
  assert.deepEqual(codes('2026-02-30,GBP,per,0,'), [
    ['bad_date', 2],
    ['currency', 2],
    ['bad_quote', 2],
    ['bad_rate', 2],
    ['bad_source', 2],
  ]);
  assert.deepEqual(codes('2026-04-01,NZD,home_per_foreign,1,x'), [
    ['future_date', 2],
    ['currency', 2],
  ]);
  assert.deepEqual(codes('2026-03-02,USD,home_per_foreign,1.6,  '), [['bad_source', 2]]);
  assert.deepEqual(codes(`2026-03-02,USD,home_per_foreign,1.6,${'x'.repeat(201)}`), [['bad_source', 2]]);
});

test('a rate of today and a source of 200 characters are accepted', () => {
  assert.deepEqual(codes(`2026-03-31,USD,home_per_foreign,1.6,${'x'.repeat(200)}`), []);
});

test('a source holds no hidden or line characters', () => {
  for (const hidden of ['\u0007', '\u200b', '\u202e', '\u2028']) {
    assert.deepEqual(codes(`2026-03-02,USD,home_per_foreign,1.6,a${hidden}b`), [['bad_source', 2]]);
  }
});

test('a file of more than 2000 rows is refused whole', () => {
  const rows = Array.from({ length: 2001 }, () => '2026-03-02,USD,home_per_foreign,1.6,x');
  assert.deepEqual(codes(...rows), [['too_many_rows', undefined]]);
});

test('one currency and date comes once, and a file without rows is refused', () => {
  const row = '2026-03-02,USD,home_per_foreign,1.6,x';
  assert.deepEqual(codes(row, row), [['repeated_rate', 3]]);
  assert.deepEqual(codes(), [['no_rows', undefined]]);
});
