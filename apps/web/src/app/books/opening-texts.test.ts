import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OpeningEntry, OpeningPlan } from './books-api.ts';
import { difference, entryWords, lineCount, mayEnter, rowProblem, stateWords } from './opening-texts.ts';

const owed = (amount: string) => ({ difference: { amount, currency: 'NZD' } }) as OpeningPlan;
const entry = (state: OpeningEntry['state'], reversed = false) => ({ state, reversed }) as OpeningEntry;

test('the difference names the side that balances the file, exactly', () => {
  assert.equal(difference(owed('0'), 2), 'Debits and credits agree.');
  assert.equal(difference(owed('123450'), 2), 'Difference to Opening balances: 1,234.50 credit.');
  assert.equal(difference(owed('-900719925474099301'), 2), 'Difference to Opening balances: 9,007,199,254,740,993.01 debit.');
});

test('every refusal the server makes for an opening file has its own words', () => {
  const codes = ['bad_header', 'repeated_code', 'unknown_account', 'bad_amount', 'both_sides', 'bad_date', 'nothing_to_book'];
  const more = ['opening_exists', 'reversal_pending', 'bank_first_date', 'pay_run_date', 'journal_before_opening', 'history_covers', 'difference', 'field_count', 'no_books'];
  for (const code of [...codes, ...more]) assert.notEqual(rowProblem({ code }), 'This could not be accepted.', code);
});

test('balances can be entered again only when no entry stands', () => {
  assert.deepEqual([null, entry('refused'), entry('booked', true)].map(mayEnter), [true, true, true]);
  assert.deepEqual([entry('pending'), entry('booked'), entry('conflicted')].map(mayEnter), [false, false, false]);
  assert.equal(stateWords(entry('pending')), 'Not yet sent');
  assert.equal(stateWords(entry('booked', true)), 'Reversed');
});

test('an entry not yet sent says that it sends itself, and no other does', () => {
  assert.equal(entryWords(entry('pending'), true), 'It is sent by itself, which may take up to ten minutes.');
  assert.match(entryWords(entry('pending'), false), /never sent to the ledger/);
  assert.deepEqual([entry('pending', true), entry('booked'), entry('refused')].map((other) => entryWords(other, false)), ['', '', '']);
});

test('the line above the table counts the accounts and names the currency', () => {
  const line = (code: string) => ({ code, amount: { amount: '1', currency: 'NZD' } }) as OpeningPlan['lines'][number];
  assert.equal(lineCount([]), 'No accounts');
  assert.equal(lineCount([line('1000'), line('1000')]), '1 account, amounts in NZD');
  assert.equal(lineCount([line('1000'), line('3000'), line('3000')]), '2 accounts, amounts in NZD');
});
