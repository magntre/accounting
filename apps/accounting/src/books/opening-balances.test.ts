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

const abroad = [
  ...accounts,
  { id: 'id-190', code: '190', role: null, foreignCurrency: 'USD' },
  { id: 'id-620', code: '620', role: 'gateway_clearing' },
  { id: 'id-830', code: '830', role: 'fx_clearing' },
];
const priced = (...lines: string[]) =>
  lines.map((line, at) => {
    const [code, debit, credit, currency, home_value] = line.split(',');
    return { row: at + 2, fields: { code, debit, credit, currency, home_value } };
  });

test('money in another currency is carried at the value given, through the clearing account', () => {
  const rows = priced('100,10,,,', '190,1000.00,,USD,1600.00', '620,200,,USD,330.00', '620,100,,EUR,190.00', '620,5,,,');
  const { problems, lines } = judgeOpening(rows, abroad, 'NZD');
  assert.deepEqual(problems, []);
  assert.deepEqual(lines, [
    { account: 'id-100', side: 'debit', amount: 1000n },
    { account: 'id-190', side: 'debit', amount: 100000n, currency: 'USD', held: { code: '190', home: 160000n } },
    { account: 'id-620', side: 'debit', amount: 20000n, currency: 'USD', held: { code: '620', home: 33000n } },
    { account: 'id-620', side: 'debit', amount: 10000n, currency: 'EUR', held: { code: '620', home: 19000n } },
    { account: 'id-620', side: 'debit', amount: 500n },
    { account: 'id-830', side: 'credit', amount: 120000n, currency: 'USD' },
    { account: 'id-830', side: 'debit', amount: 193000n },
    { account: 'id-830', side: 'credit', amount: 10000n, currency: 'EUR' },
    { account: 'id-830', side: 'debit', amount: 19000n },
  ]);
  const { debits, credits, difference, lines: all } = balance(lines, 'opening');
  assert.deepEqual([debits, credits, difference], [213500n, 0n, 213500n]);
  assert.deepEqual(all.at(-1), { account: 'opening', side: 'credit', amount: 213500n });
});

test('a row in another currency is refused by what is wrong with it', () => {
  const judged = (line: string, held = abroad) =>
    judgeOpening(priced(line), held, 'NZD').problems.map(({ column, code }) => `${column} ${code}`);
  assert.deepEqual(judged('190,5,,,'), ['currency currency']);
  assert.deepEqual(judged('190,5,,EUR,9'), ['currency currency']);
  assert.deepEqual(judged('100,5,,USD,9'), ['currency foreign_bank_first']);
  assert.deepEqual(judged('100,5,,GBP,9'), ['currency currency']);
  assert.equal(judgeOpening(priced('100,5,,EUR,9'), abroad, 'NZD').problems[0]!.value, 'EUR');
  assert.deepEqual(judged('620,5,,GBP,9'), ['currency currency']);
  assert.deepEqual(judged('190,,5,USD,9'), ['credit not-built']);
  assert.deepEqual(judged('190,5,5,USD,9'), ['credit both_sides']);
  assert.deepEqual(judged('190,5.001,,USD,9'), ['debit bad_amount']);
  assert.deepEqual(judged('190,5,,USD,'), ['home_value bad_amount']);
  assert.deepEqual(judged('190,5,,USD,0'), ['home_value bad_amount']);
  assert.deepEqual(judged('100,5,,NZD,9'), ['home_value bad_amount']);
  assert.deepEqual(judged('190,,,USD,'), []);
  assert.deepEqual(judged('190,0.00,0,USD,'), []);
  assert.deepEqual(judged('190,,,USD,9'), ['home_value bad_amount']);
  assert.deepEqual(judged('100,0,,,9'), ['home_value bad_amount']);
  assert.deepEqual(judged('190,,,USD,0.00'), []);
  assert.deepEqual(judged('190,5,0.00,USD,9'), []);
  assert.deepEqual(judged('100,5,,NZD,'), []);
  assert.deepEqual(judgeOpening(priced('190,5,,USD,9'), abroad.slice(0, -1), 'NZD').problems.map(({ code }) => code), ['no_role']);
  const twice = judgeOpening(priced('620,5,,USD,9', '620,5,,USD,9'), abroad, 'NZD').problems;
  assert.deepEqual(twice.map(({ row, code }) => `${row} ${code}`), ['3 repeated_code']);
});

test('the clearing account for other currencies takes no opening amount', () => {
  const held = [...accounts, { id: 'id-410', code: '410', role: 'fx_clearing' }];
  assert.deepEqual(judgeOpening(rows('410,,', '100,1,'), held, 'NZD').problems, []);
  assert.deepEqual(
    judgeOpening(rows('410,5,'), held, 'NZD').problems.map(({ row, code }) => `${row} ${code}`),
    ['2 account'],
  );
});

test('money owed in another currency goes through the clearing account, one pair for each account', () => {
  const owing = [
    ...abroad,
    { id: 'id-610', code: '610', role: 'receivable' },
    { id: 'id-800', code: '800', role: 'payable' },
  ];
  const given = priced('610,100,,USD,160.00', '610,7,,,', '800,,50,USD,85.00', '190,10,,USD,17.00');
  const { problems, lines } = judgeOpening(given, owing, 'NZD');
  assert.deepEqual(problems, []);
  assert.deepEqual(lines, [
    { account: 'id-610', side: 'debit', amount: 10000n, currency: 'USD', held: { code: '610', home: 16000n, owed: true } },
    { account: 'id-610', side: 'debit', amount: 700n },
    { account: 'id-800', side: 'credit', amount: 5000n, currency: 'USD', held: { code: '800', home: 8500n, owed: true } },
    { account: 'id-190', side: 'debit', amount: 1000n, currency: 'USD', held: { code: '190', home: 1700n } },
    { account: 'id-830', side: 'credit', amount: 10000n, currency: 'USD' },
    { account: 'id-830', side: 'debit', amount: 16000n },
    { account: 'id-830', side: 'debit', amount: 5000n, currency: 'USD' },
    { account: 'id-830', side: 'credit', amount: 8500n },
    { account: 'id-830', side: 'credit', amount: 1000n, currency: 'USD' },
    { account: 'id-830', side: 'debit', amount: 1700n },
  ]);
  const unusual = priced('610,,1,USD,9', '800,1,,USD,9');
  assert.deepEqual(
    judgeOpening(unusual, owing, 'NZD').problems.map(({ column, code }) => `${column} ${code}`),
    ['credit not-built', 'debit not-built'],
  );
});

test('money held for customers takes no opening amount until it can be brought in by customer', () => {
  const chart = [...accounts, { id: 'id-250', code: '250', role: 'money_held' }];
  assert.deepEqual(
    judgeOpening(rows('250,,5'), chart, 'NZD').problems.map(({ row, code }) => `${row} ${code}`),
    ['2 not-built'],
  );
});
