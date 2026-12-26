import assert from 'node:assert/strict';
import test from 'node:test';
import { balance, judgeDate, judgeOpening, type OpeningLine } from './opening-balances.ts';

test('the date is a real one, from 1900 to today where the books are', () => {
  const now = new Date('2026-03-31T12:00:00Z');
  const judged = (date: string, zone = 'Pacific/Auckland') => judgeDate(date, zone, now)?.code;
  for (const date of ['1900-01-01', '2026-03-31', '2026-04-01']) assert.equal(judged(date), undefined, date);
  for (const date of ['1899-12-31', '2026-04-02', '2026-02-29', '2026-13-01', '1/4/2026', '', '2026-03-31x']) {
    assert.equal(judged(date), 'bad_date', date);
  }
  assert.equal(judged('2026-04-01', 'UTC'), 'bad_date');
});

const accounts = ['100', '200', '300'].map((code) => ({ id: `id-${code}`, code, role: null }));
const rows = (...lines: string[]) =>
  lines.map((line, at) => {
    const [code, debit, credit] = line.split(',');
    return { row: at + 2, fields: { code, debit, credit } };
  });

test('a row gives one line, a row with no amount or zero gives none', () => {
  const { problems, lines } = judgeOpening(rows('100,12.5,', '200,0,7', '300,,0.00'), accounts, 'NZD');
  assert.deepEqual(problems, []);
  assert.deepEqual(lines, [
    { account: 'id-100', side: 'debit', amount: 1250n },
    { account: 'id-200', side: 'credit', amount: 700n },
  ]);
});

test('an unknown or repeated code, both sides and a bad amount are refused by row and column', () => {
  const { problems } = judgeOpening(rows('100,1,', '999,1,', '100,2,', '200,1,1', '300,-1,x'), accounts, 'NZD');
  assert.deepEqual(
    problems.map(({ row, column, code }) => `${row} ${column} ${code}`),
    [
      '3 code unknown_account',
      '4 code repeated_code',
      '5 credit both_sides',
      '6 debit bad_amount',
      '6 credit bad_amount',
    ],
  );
});

test('the difference is balanced on the other side, and no difference adds no line', () => {
  const debit: OpeningLine = { account: 'a', side: 'debit', amount: 500n };
  const credit: OpeningLine = { account: 'b', side: 'credit', amount: 200n };
  const more = balance([debit, credit], 'opening');
  assert.deepEqual([more.debits, more.credits, more.difference], [500n, 200n, 300n]);
  assert.deepEqual(more.lines.at(-1), { account: 'opening', side: 'credit', amount: 300n });
  assert.deepEqual(balance([credit], 'opening').lines.at(-1), { account: 'opening', side: 'debit', amount: 200n });
  assert.equal(balance([debit, { ...credit, amount: 500n }], 'opening').lines.length, 2);
});

test('a repeated code is named only when the chart has it, and a bad amount says the largest', () => {
  const { problems } = judgeOpening(rows('100,1,', '100,2,', '999,1,', '999,1,', '200,10000000000000,'), accounts, 'NZD');
  assert.deepEqual(problems.filter(({ code }) => code === 'repeated_code').map(({ value }) => value), ['100', undefined]);
  assert.match(problems.at(-1)!.message, /at most 9999999999999\.99$/);
});

test('a foreign currency account takes no opening amount, and a row without one passes', () => {
  const held = [...accounts, { id: 'id-400', code: '400', role: null, foreignBank: true }];
  assert.deepEqual(judgeOpening(rows('400,,', '100,1,'), held, 'NZD').problems, []);
  assert.deepEqual(
    judgeOpening(rows('400,5,'), held, 'NZD').problems.map(({ row, code }) => `${row} ${code}`),
    ['2 not-built'],
  );
});

test('the clearing account for other currencies takes no opening amount', () => {
  const held = [...accounts, { id: 'id-410', code: '410', role: 'fx_clearing' }];
  assert.deepEqual(judgeOpening(rows('410,,', '100,1,'), held, 'NZD').problems, []);
  assert.deepEqual(
    judgeOpening(rows('410,5,'), held, 'NZD').problems.map(({ row, code }) => `${row} ${code}`),
    ['2 account'],
  );
});
