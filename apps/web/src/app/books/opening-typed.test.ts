import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../../../../../libs/web/src/api.ts';
import { problem } from './opening-texts.ts';
import { typedAccounts, typedFile, typedProblem, typedWords, type Typed } from './opening-typed.ts';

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
    ['1000', { debit: ' 2500.00 ' }],
    ['1010', { debit: '1000', home: '1600' }],
    ['2500', { debit: '', credit: ' ' }],
  ]);
  assert.deepEqual(typedFile(accounts, typed, new Map([['1010', 'USD']])), {
    codes: ['1000', '1010', '4000'],
    text: 'code,debit,credit,currency,home_value\n"1000","2500.00","","",""\n"1010","1000","","USD","1600"\n"4000","","1,5","",""\n',
  });
});

test('a refused row names its account and box instead of a row of a file', () => {
  const names = new Map([['1010', 'Dollars']]);
  assert.match(typedProblem({ code: 'bad_amount', row: 3, column: 'debit' }, ['1000', '1010'], names), /^1010 Dollars, Debit: Enter an amount/);
  assert.match(typedProblem({ code: 'bad_amount', row: 3, column: 'home_value' }, ['1000', '1010'], names), /^1010 Dollars, Worth: A row with a foreign amount/);
  assert.equal(typedProblem({ code: 'bad_date' }, [], names), 'The date cannot be in the future.');
  assert.doesNotMatch(typedProblem({ code: 'bad_amount', row: 4, column: 'debit' }, ['1000', '1010'], names), /Dollars/);
});

test('a refused check asks for the boxes to be corrected, not a file', () => {
  assert.match(typedWords(problem('check', new ApiError(400, 'bad_file', 'r', [{ code: 'bad_amount', row: 2 }]))), /Correct the boxes and check again\./);
});
