import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Account } from '../../../../../libs/api/src/routes.ts';
import { fileRows } from '../bank/file-columns.ts';
import { accountFor, accountWords, beside, entries, fileProblems, firstColumns, firstNamed, mostAssets, noAnswers, openingLines, stillNeeded, written } from './assets-file.ts';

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
  assert.deepEqual([choice.name, choice.account, choice.bought, choice.cost, choice.method, choice.rate, choice.taxValue, choice.available, choice.format], ['Asset name', 'Asset class', 'Purchase date', 'Cost', 'Depreciation method', 'Rate', 'Closing tax value', '', 'DD/MM/YYYY']);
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
      'Row 2 of the file: the method “pool” is not known. Write diminishing value or straight line.',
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
  const done = written(rows, { ...choice, format: 'MM/DD/YYYY' }, { ...noAnswers, yearEnd: '2026-03-31' }, choices);
  assert.ok('bought' in done);
  assert.deepEqual([done.bought, done.rates], [['2024-02-03', '2026-11-01'], ['8.5', '100']]);
});
