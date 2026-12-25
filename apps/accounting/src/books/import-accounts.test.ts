import assert from 'node:assert/strict';
import test from 'node:test';
import { refused } from '../refusal.ts';
import { judgeChart } from './import-accounts.ts';

const judged = (...accounts: [string, string, string?][]) =>
  judgeChart(accounts.map(([code, name, type = 'asset'], index) => ({ row: index + 2, fields: { code, name, type } })))
    .map(({ row, code }) => `${row} ${code}`);

test('codes, names and types have their limits', () => {
  assert.deepEqual(judged(['a'.repeat(20), 'x'.repeat(100)], ['1.2-b', '🙂'.repeat(100), 'expense']), []);
  assert.deepEqual(
    judged(['a'.repeat(21), 'x'], ['', 'x'], ['b', 'x'.repeat(101)], ['c', ''], ['d', 'a\tb'], ['e', 'x', 'Asset']),
    ['2 bad_code', '3 bad_code', '4 bad_name', '5 bad_name', '6 bad_name', '7 bad_type'],
  );
  assert.deepEqual(judged(['1', 'a'], ['1', 'b']), ['3 repeated_code']);
  const twice = judgeChart([2, 3].map((row) => ({ row, fields: { code: '1', name: 'a', type: 'asset' } })));
  assert.equal(twice[0]?.value, '1');
});

test('only the first problems are listed, and the rest counted', () => {
  const problem = { code: 'x', message: 'x' };
  const result = refused(...Array.from({ length: 23 }, () => problem));
  assert.equal(result.refused.length, 20);
  assert.equal(result.more, 3);
});
