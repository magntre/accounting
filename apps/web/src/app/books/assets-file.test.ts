import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Account } from '../../../../../libs/api/src/routes.ts';
import { fileRows } from '../bank/file-columns.ts';
import { accountFor, accountWords, beside, entries, fileProblems, firstColumns, firstNamed, mostAssets, noAnswers, keptColumns, openingLines, stillNeeded, totalProblems, totalRows, dateAsked, unknownMethods, written } from './assets-file.ts';

const account = (code: string, name: string): Account => ({ code, name, type: 'asset' }) as Account;
const choices = [account('1500', 'Vehicles'), account('1510', 'Vehicles depreciation'), account('1600', 'Tools')];
const read = (text: string) => {
  const rows = fileRows(new TextEncoder().encode(text))!;
  const choice = firstColumns(rows);
  return { choice, entries: entries(rows, choice) };
};
const schedule = 'Depreciation schedule\nAsset name,Asset class,Purchase date,Cost,Depreciation method,Rate,Closing tax value\nVan,Motor vehicles,31/01/2024,"$42,000.00",DV,30%,"20,580.00"\nSaw,tools,02/03/2025,900,Straight line,40,540';
const answers = { ...noAnswers, yearEnd: '2026-03-31', accounts: { 'Motor vehicles': '1500' }, accumulated: { '1500': '1510' } };

test('an old schedule is read into the columns the server takes', () => {
  const { choice, entries: rows } = read(schedule);
  assert.deepEqual([choice.name, choice.account, choice.bought, choice.cost, choice.method, choice.rate, choice.taxValue, choice.available, choice.order], ['Asset name', 'Asset class', 'Purchase date', 'Cost', 'Depreciation method', 'Rate', 'Closing tax value', '', '']);
  assert.deepEqual(accountWords(rows, choices), ['Motor vehicles', 'tools']);
  assert.equal(stillNeeded(choice, answers, rows), null);
  assert.equal(stillNeeded(choice, noAnswers, rows), 'Give the year end the tax values are at.');
  assert.deepEqual(written(rows, choice, answers, choices), {
    csv: [
      'name,account,accumulated,building,bought,available,cost,method,rate,at,tax_value,boost_to_date',
      'Van,1500,1510,no,2024-01-31,2024-01-31,"$42,000.00",diminishing_value,30,2026-03-31,"20,580.00",',
      'Saw,1600,,no,2025-03-02,2025-03-02,900,straight_line,40,2026-03-31,540,',
    ].join('\n'),
    rows: [3, 4],
    bought: ['2024-01-31', '2025-03-02'],
    rates: ['30', '40'],
  });
});

test('a row that cannot be read is named by its row of the file', () => {
  const { choice, entries: rows } = read('name,account,bought,cost,method,rate,tax value,building\nVan,9999,31/02/2024,1,pool,30,1,perhaps');
  assert.deepEqual(written(rows, choice, noAnswers, choices), {
    unread: [
      'Row 2 of the file: choose an account for “9999”.',
      'Row 2 of the file: the day it was bought is not read.',
      'Row 2 of the file: choose the method for “pool”.',
      'Row 2 of the file: the building column says “perhaps”. Write yes or no.',
    ],
  });
});

test('what the server refuses is said with the row and heading of the file', () => {
  const { choice } = read(schedule);
  const details = [
    { code: 'invalid_amount', row: 3, column: 'tax_value' },
    { code: 'already_registered', row: 2 },
    { code: 'not_a_year_end', row: 2, column: 'at' },
    { code: 'not_a_year_end', row: 3, column: 'at' },
  ];
  assert.deepEqual(fileProblems(details, [3, 4], choice), [
    'Row 4 of the file: check “Closing tax value”. It must be a number, the cost more than zero, and the tax value and Boost together no more than the cost.',
    'Row 3 of the file: the register already has an asset with this name, day bought and cost.',
    'The year end you gave is not the last day of a financial year.',
  ]);
});

test('tax values are totalled beside the opening balance less accumulated depreciation', () => {
  const { choice, entries: rows } = read(schedule);
  const line = (code: string, side: 'debit' | 'credit', amount: string) => ({ code, side, amount: { amount, currency: 'NZD' } });
  const lines = [line('1500', 'debit', '4200000'), line('1510', 'credit', '2142000')];
  assert.deepEqual(beside(rows, choice, answers, choices, lines, 'NZD', 2), [
    { codes: ['1500'], taxValue: 2058000n, opening: 2058000n },
    { codes: ['1600'], taxValue: 54000n, opening: 0n },
  ]);
  assert.equal(beside(rows, choice, answers, choices, null, 'NZD', 2)[0]!.opening, null);
  const shared = { ...answers, accumulated: { '1500': '1510', '1600': '1510' } };
  assert.deepEqual(beside(rows, choice, shared, choices, lines, 'NZD', 2), [{ codes: ['1500', '1600'], taxValue: 2112000n, opening: 2058000n }]);
  const crossed = { ...answers, accumulated: { '1600': '1500' } };
  assert.deepEqual(beside(rows, choice, crossed, choices, lines, 'NZD', 2), [{ codes: ['1500', '1600'], taxValue: 2112000n, opening: 4200000n }]);
});

test('a blank cell or a word such as constructor is asked about, never filled in', () => {
  const { choice, entries: rows } = read('name,account,bought,in use,cost,method,rate,tax value\nVan,constructor,01/02/2024,,1,dv,30,1');
  assert.equal(accountFor('constructor', noAnswers, choices), '');
  assert.deepEqual(written(rows, choice, noAnswers, choices), {
    unread: ['Row 2 of the file: choose an account for “constructor”.', 'Row 2 of the file: the day it was in use from is not read.'],
  });
});

test('the file is held to the size of the register, and a long list of problems says it was cut', () => {
  const { choice, entries: rows } = read(schedule);
  const many = (count: number) => Array.from({ length: count }, () => rows[0]!);
  assert.equal(stillNeeded(choice, answers, many(mostAssets)), null);
  assert.equal(stillNeeded(choice, answers, many(mostAssets + 1)), 'The file has more than 2,000 rows, the most the register takes.');
  const named = Array.from({ length: 51 }, (_, index) => ({ ...rows[0]!, account: `class ${index}` }));
  assert.equal(stillNeeded(choice, answers, named.slice(1)), null);
  assert.equal(stillNeeded(choice, answers, named), 'The account column has more than 50 different names. Check it is the right column.');
  const said = Array.from({ length: 21 }, (_, index) => `problem ${index}`);
  assert.deepEqual(firstNamed(said.slice(0, 19)), said.slice(0, 19));
  assert.deepEqual(firstNamed(said.slice(0, 20)).slice(19), ['problem 19', 'Only the first 20 problems are looked at: there may be more.']);
  assert.deepEqual(firstNamed(said).slice(19), ['problem 19', 'Only the first 20 problems are looked at: there may be more.']);
});

test('only an opening balance that stands is shown, a foreign line at its home amount', () => {
  const home = { code: '1600', side: 'debit' as const, amount: { amount: '500', currency: 'USD' }, home: { amount: '900', currency: 'NZD' } };
  const entry = { date: '2026-03-31', state: 'booked' as const, entryId: '1', refusal: null, reversed: false, lines: [home] };
  assert.deepEqual(openingLines(entry), [home]);
  assert.equal(openingLines({ ...entry, reversed: true }), null);
  assert.equal(openingLines({ ...entry, state: 'refused' }), null);
  assert.deepEqual(openingLines({ ...entry, state: 'pending' }), [home]);
  const { choice, entries: rows } = read(schedule);
  assert.equal(beside(rows, choice, answers, choices, [home], 'NZD', 2)[1]!.opening, 900n);
});

test('one problem said for many rows is not called a cut list', () => {
  const { choice } = read(schedule);
  const details = Array.from({ length: 20 }, () => ({ code: 'not_a_year_end', row: 2, column: 'at' }));
  assert.deepEqual(fileProblems(details, [3, 4], choice), ['The year end you gave is not the last day of a financial year.']);
});

test('the days and rates said are the lowest and highest, read the way the dates were said to be written', () => {
  const { choice, entries: rows } = read('name,account,bought,cost,method,rate,tax value\nA,1600,05/07/2025,1,dv,100,1\nB,1600,02/03/2024,1,dv,40,1\nC,1600,11/01/2026,1,dv,8.5,1');
  const done = written(rows, { ...choice, order: 'MM/DD/YYYY' }, { ...noAnswers, yearEnd: '2026-03-31' }, choices);
  assert.ok('bought' in done);
  assert.deepEqual([done.bought, done.rates], [['2024-02-03', '2026-11-01'], ['8.5', '100']]);
});

test('dates that fit both orders are asked about, and dates that prove one are not', () => {
  const head = 'name,account,bought,in use,cost,method,rate,tax value\n';
  const either = read(`${head}A,1600,02/06/2024,03/06/2024,1,dv,30,1`);
  assert.equal(dateAsked(either.entries, either.choice), '02/06/2024');
  assert.equal(stillNeeded(either.choice, { ...answers, everyAccount: '1600' }, either.entries), 'Say how the dates are written: 02/06/2024 can be read two ways.');
  const proved = read(`${head}A,1600,02/06/2024,13/06/2024,1,dv,30,1`);
  assert.equal(dateAsked(proved.entries, proved.choice), undefined);
  const done = written(proved.entries, proved.choice, answers, choices);
  assert.ok('csv' in done && done.csv.includes(',2024-06-02,2024-06-13,'));
  assert.equal(dateAsked(proved.entries, { ...proved.choice, available: '' }), '02/06/2024');
  const noDay = read(`${head}A,1600,00/05/2024,05/00/2024,1,dv,30,1`);
  assert.equal(dateAsked(noDay.entries, noDay.choice), undefined);
});

test('a method word of the old system is matched once, and never filled in', () => {
  const { choice, entries: rows } = read('name,account,bought,cost,method,rate,tax value\nA,1600,13/01/2024,1,SOMETHING,30,1\nB,1600,13/01/2024,1,,30,1\nC,1600,13/01/2024,1,constructor,30,1');
  assert.deepEqual(unknownMethods(rows), ['SOMETHING', 'constructor']);
  assert.deepEqual(written(rows, choice, noAnswers, choices), {
    unread: ['Row 2 of the file: choose the method for “SOMETHING”.', 'Row 3 of the file: it has no method.', 'Row 4 of the file: choose the method for “constructor”.'],
  });
  const said = { ...answers, methods: { SOMETHING: 'straight_line' as const, constructor: 'diminishing_value' as const } };
  const done = written(rows.filter(({ method }) => method), choice, said, choices);
  assert.ok('csv' in done && done.csv.includes('straight_line') && done.csv.includes('diminishing_value'));
});

test('a method column of many different words is taken as the wrong column', () => {
  const { choice, entries: rows } = read('name,account,bought,cost,method,rate,tax value\nA,1600,13/01/2024,1,dv,30,1');
  const worded = (count: number) => Array.from({ length: count }, (_, index) => ({ ...rows[0]!, method: `word ${index}` }));
  assert.equal(stillNeeded(choice, answers, worded(10)), null);
  assert.equal(unknownMethods(worded(10)).length, 10);
  assert.equal(stillNeeded(choice, answers, worded(11)), 'The method column has more than 10 different words. Check it is the right column.');
});

test('a file with no account column takes the one account said for every row', () => {
  const { choice, entries: rows } = read('name,bought,cost,method,rate,tax value\nA,13/01/2024,900,dv,30,540');
  const said = { ...noAnswers, yearEnd: '2026-03-31', everyAccount: '1600', accumulated: { '1600': '1510' } };
  assert.equal(stillNeeded(choice, { ...said, everyAccount: '' }, rows), 'Choose the asset account.');
  assert.equal(stillNeeded(choice, said, rows), null);
  const done = written(rows, choice, said, choices);
  assert.ok('csv' in done && done.csv.includes('\nA,1600,1510,no,'));
  assert.deepEqual(beside(rows, choice, said, choices, [], 'NZD', 2), [{ codes: ['1600'], taxValue: 54000n, opening: 0n }]);
});

test('a total row is left out of the assets and checked against what the rows add up to', () => {
  const text = 'Item,Purchase date,Cost,Dep Type,Dep %,Closing tax value\nVan,31/01/2024,"$42,000.00",DV,30%,"20,580.00"\nSaw,02/03/2025,900,SL,40,540\nTotal,,"$42,900.00",,,"21,120.00"';
  const rows = fileRows(new TextEncoder().encode(text))!;
  const choice = firstColumns(rows);
  assert.deepEqual([choice.name, choice.method, choice.rate], ['Item', 'Dep Type', 'Dep %']);
  const found = entries(rows, choice);
  const totals = totalRows(rows, choice);
  assert.deepEqual([found.map(({ row }) => row), totals.map(({ row }) => row)], [[2, 3], [4]]);
  assert.deepEqual(totalProblems(totals, found, choice, 'NZD', 2), []);
  assert.deepEqual(totalProblems(totals, found.slice(1), choice, 'NZD', 2), [
    'The total row, row 4, says 42,900.00 for “Cost”. The rows read add up to 900.00.',
    'The total row, row 4, says 21,120.00 for “Closing tax value”. The rows read add up to 540.00.',
  ]);
  assert.deepEqual(totalProblems([totals[0]!, totals[0]!], found, choice, 'NZD', 2), ['Rows 4, 4 of the file all read as a total row. Leave one, for the whole file.']);
  assert.deepEqual(totalProblems([{ ...totals[0]!, cost: 'n/a', taxValue: '' }], found, choice, 'NZD', 2), ['Row 4 of the file is the total row, and its “Cost” cannot be read.']);
});

test('an asset called Total with a day bought stays an asset', () => {
  const { entries: rows } = read('name,account,bought,cost\nTotal,1500,2024-01-31,900');
  assert.equal(rows.length, 1);
});

test('a corrected file with the same headings keeps what was chosen, the date order only where it is still asked', () => {
  const file = (day: string) => fileRows(new TextEncoder().encode(`Schedule\nAsset name,Purchase date,Cost\nVan,${day},1`))!;
  const before = { ...firstColumns(file('02/06/2024')), cost: '', order: 'MM/DD/YYYY' as const };
  const names = ['Asset name', 'Purchase date', 'Cost'];
  assert.deepEqual(keptColumns(file('03/06/2024'), names, before), before);
  assert.equal(keptColumns(file('2024-06-02'), names, before)?.order, '');
  assert.equal(keptColumns(file('02/06/2024'), ['Asset name', 'Price'], before), undefined);
});

test('the Investment Boost in a total row is checked too', () => {
  const rows = fileRows(new TextEncoder().encode('name,bought,boost\nVan,2025-06-02,200\nSaw,2025-06-02,\nTotals,,300'))!;
  const choice = firstColumns(rows);
  assert.deepEqual(totalProblems(totalRows(rows, choice), entries(rows, choice), choice, 'NZD', 2), ['The total row, row 4, says 300.00 for “boost”. The rows read add up to 200.00.']);
});
