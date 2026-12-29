import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../../../../../libs/web/src/api.ts';
import { problem } from './opening-texts.ts';
import { anyTyped, typedAccounts, typedFile, typedProblem, typedTotals, typedWords, type Typed } from './opening-typed.ts';

const account = (code: string, type: string, stopped?: boolean) => ({ code, name: `Account ${code}`, type, stopped });
const accounts = [account('1000', 'asset'), account('1010', 'asset'), account('1020', 'asset', true), account('2500', 'liability'), account('4000', 'income'), account('OPENING', 'equity')];

test('income and expense are kept apart, and accounts that take no balance are left out', () => {
  const { held, earned } = typedAccounts(accounts);
  assert.deepEqual(held.map(({ code }) => code), ['1000', '1010', '2500']);
  assert.deepEqual(earned.map(({ code }) => code), ['4000']);
});

test('the filled boxes make the file that would have been uploaded', () => {
  const typed: Typed = new Map([
    ['4000', { credit: '1,5' }],
    ['1000', { debit: ' 18,450.00 ' }],
    ['1010', { debit: '1000', home: '1600' }],
    ['2500', { debit: '', credit: ' ' }],
  ]);
  assert.deepEqual(typedFile(accounts, typed, new Map([['1010', 'USD']])), {
    codes: ['1000', '1010', '4000'],
    text: 'code,debit,credit,currency,home_value\n"1000","18450.00","","",""\n"1010","1000","","USD","1600"\n"4000","","1,5","",""\n',
  });
});

test('a refused row names its account and box instead of a row of a file', () => {
  const names = new Map([['1010', 'Dollars']]);
  for (const [column, box] of [['debit', 'Debit'], ['credit', 'Credit']] as const) {
    assert.equal(typedProblem({ code: 'bad_amount', row: 3, column }, ['1000', '1010'], names), `1010 Dollars, ${box}: Enter an amount such as 18,450.00, at most 9999999999999.99, without a minus sign.`);
  }
  assert.match(typedProblem({ code: 'bad_amount', row: 3, column: 'home_value' }, ['1000', '1010'], names), /^1010 Dollars, Worth: A row with a foreign amount/);
  assert.equal(typedProblem({ code: 'bad_date' }, [], names), 'The date cannot be in the future.');
  assert.doesNotMatch(typedProblem({ code: 'bad_amount', row: 4, column: 'debit' }, ['1000', '1010'], names), /Dollars/);
});

test('a refused check asks for the boxes to be corrected, not a file', () => {
  assert.match(typedWords(problem('check', new ApiError(400, 'bad_file', 'r', [{ code: 'bad_amount', row: 2 }]))), /Correct the boxes and check again\./);
});

test('well-formed thousands commas are taken out, and others are left to be refused', () => {
  const typed: Typed = new Map([['1000', { debit: '12,500' }], ['2500', { credit: '1,234.50' }], ['4000', { credit: '1,23' }]]);
  assert.equal(typedFile(accounts, typed, new Map()).text, 'code,debit,credit,currency,home_value\n"1000","12500","","",""\n"2500","","1234.50","",""\n"4000","","1,23","",""\n');
});

test('the totals follow what is typed, a foreign amount counting at its worth', () => {
  const foreign = new Map([['1010', 'USD']]);
  const totals = (entries: ConstructorParameters<typeof Map<string, { debit?: string; credit?: string; home?: string }>>[0]) => typedTotals(accounts, new Map(entries), foreign, 2);
  assert.equal(totals([['1000', { debit: '12,500' }], ['2500', { credit: '12000' }]]), 'Debits 12,500.00, credits 12,000.00, 500.00 more in debits.');
  assert.equal(totals([['1010', { debit: '100', home: '160' }], ['2500', { credit: '160.00' }]]), 'Debits 160.00, credits 160.00.');
  assert.equal(totals([['1010', { debit: '100' }], ['2500', { credit: '1,23' }]]), 'Debits 0.00, credits 0.00. Not counted yet: 2 amounts that are unfinished.');
  assert.equal(anyTyped(new Map([['1000', { debit: ' ' }]])), false);
  assert.match(totals([['1000', { debit: '12.' }], ['2500', { credit: '+5' }], ['4000', { credit: '-5' }]]), /^Debits 0\.00, credits 0\.00\. .*3 amounts/);
  assert.match(totals([['1010', { debit: '100', home: '0' }]]), /^Debits 0\.00, credits 0\.00\. .*1 amount/);
  assert.equal(typedTotals(accounts, new Map([['1010', { debit: '1.25', home: '200' }]]), foreign, 0), 'Debits 200, credits 0, 200 more in debits.');
});
