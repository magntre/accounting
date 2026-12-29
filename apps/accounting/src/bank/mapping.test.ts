import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgeMapping } from './mapping.ts';

const good = { date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: 'Amount', description: ['Payee', 'Code'] };
const judge = (given: unknown) => judgeMapping(Buffer.from(typeof given === 'string' ? given : JSON.stringify(given)));

test('a mapping names its columns, and rows above the heading are none unless said', () => {
  assert.deepEqual(judge(good), { skip: 0, ...good });
  assert.deepEqual(judge({ ...good, skip: 3 }), { ...good, skip: 3 });
});

test('a mapping that is incomplete, or says more, is refused', () => {
  const wrong = [
    'not json',
    [good],
    { ...good, flip: true },
    { ...good, skip: -1 },
    { ...good, skip: 1.5 },
    { ...good, skip: 101 },
    { ...good, description: Array(11).fill('P') },
    { ...good, amount: 'x'.repeat(101) },
    { ...good, amount: 'a\tb' },
    { ...good, date: { column: 'Date', format: 'YYYY-DD-MM' } },
    { ...good, date: { column: '', format: 'DD/MM/YYYY' } },
    { ...good, amount: undefined },
    { ...good, description: [] },
    { ...good, description: ['Payee', 7] },
    `${' '.repeat(16 * 1024)}{}`,
  ];
  for (const given of wrong) {
    const result = judge(given);
    assert.ok('refused' in result, JSON.stringify(given));
    assert.equal(result.refused[0].code, 'bad_mapping');
  }
});

test('amounts may be two different columns, money in and money out', () => {
  const two = { ...good, amount: { in: 'Deposits', out: 'Withdrawals' } };
  assert.deepEqual(judge(two), { skip: 0, ...two });
  for (const amount of [{ in: 'A' }, { in: 'A', out: 'A' }, { in: 'A', out: '' }, { in: 'A', out: 'B', sign: 'C' }, ['A', 'B']]) {
    assert.ok('refused' in judge({ ...good, amount }), JSON.stringify(amount));
  }
});

test('a bank file may be written month first', () => {
  const found = judge({ date: { column: 'Date', format: 'MM/DD/YYYY' }, amount: 'Amount', description: ['Payee'] });
  assert.ok(!('refused' in found));
  assert.equal(found.date.format, 'MM/DD/YYYY');
});
