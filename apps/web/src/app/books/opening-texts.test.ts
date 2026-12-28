import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../api.ts';
import type { OpeningEntry, OpeningPlan } from './books-api.ts';
import { pointsToBank } from '../missing-role-texts.ts';
import { difference, gstProblem, gstShut, entryWords, gstMove, lineCount, lineFigures, mayEnter, rowProblem, stateWords } from './opening-texts.ts';

const owed = (amount: string) => ({ difference: { amount, currency: 'NZD' } }) as OpeningPlan;
const entry = (state: OpeningEntry['state'], reversed = false) => ({ state, reversed }) as OpeningEntry;

test('the difference names the side that balances the file, exactly', () => {
  assert.equal(difference(owed('0'), 2), 'Debits and credits agree.');
  assert.equal(difference(owed('123450'), 2), 'Difference to Opening balances: 1,234.50 credit.');
  assert.equal(difference(owed('-900719925474099301'), 2), 'Difference to Opening balances: 9,007,199,254,740,993.01 debit.');
});

test('every refusal the server makes for an opening file has its own words', () => {
  const codes = ['bad_header', 'repeated_code', 'unknown_account', 'bad_amount', 'both_sides', 'bad_date', 'nothing_to_book', 'currency', 'no_role', 'account', 'not-built', 'foreign_bank_first'];
  const more = ['opening_exists', 'opening_added', 'reversal_pending', 'bank_first_date', 'pay_run_date', 'journal_before_opening', 'history_covers', 'difference', 'field_count', 'no_books'];
  for (const code of [...codes, ...more]) assert.notEqual(rowProblem({ code }), 'This could not be accepted.', code);
});

test('a foreign row before its bank account says which account to add', () => {
  const said = (value: string) => rowProblem({ code: 'foreign_bank_first', row: 3, column: 'currency', value });
  assert.match(said('USD'), /^Row 3, currency: Add the US dollar bank account first, in Bank, Bank accounts\./);
  assert.ok(pointsToBank(said('EUR')) && said('EUR').includes('euro bank account'));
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

test('lines in more than one currency name each, with the home value of a foreign one', () => {
  const money = (amount: string, currency: string) => ({ amount, currency });
  const lines: OpeningPlan['lines'] = [
    { code: '190', side: 'debit', amount: money('100000', 'USD'), home: money('160000', 'NZD') },
    { code: '970', side: 'credit', amount: money('160000', 'NZD') },
  ];
  assert.equal(lineCount(lines), '2 accounts, amounts in USD and NZD');
  assert.deepEqual(lineFigures(lines, 2), [
    { code: '190', debit: '1,000.00 USD (1,600.00 NZD)', credit: '' },
    { code: '970', debit: '', credit: '1,600.00 NZD' },
  ]);
  assert.deepEqual(lineFigures(lines.slice(1), 2), [{ code: '970', debit: '', credit: '1,600.00' }]);
});

test('a wrong home value is not worded as a wrong debit or credit', () => {
  assert.match(rowProblem({ code: 'bad_amount', row: 3, column: 'home_value' }), /^Row 3, home_value: A row with a foreign amount needs its worth here/);
  assert.match(rowProblem({ code: 'bad_amount', row: 3, column: 'debit' }), /^Row 3, debit: Enter an amount/);
  assert.match(rowProblem({ code: 'field_count', row: 3 }), /as many fields as the first row/);
});

test('the move of unpaid GST says what is carried, what is held and where it goes', () => {
  const money = (amount: string) => ({ amount, currency: 'NZD' });
  const names = new Map([['820', 'GST'], ['835', 'GST unpaid']]);
  const words = gstMove({ date: '2026-03-31', from: '820', to: '835', carried: money('1500'), held: money('0'), difference: money('1500') }, names, 2);
  assert.equal(words.found, 'The unpaid invoices and bills carry GST of 15.00 to pay. The opening balances hold 0.00 on 835 GST unpaid. Until this is settled, those with GST cannot be paid or credited.');
  assert.equal(words.move, 'Move 15.00 from 820 GST to 835 GST unpaid, as at the end of 31 Mar 2026. The total of the two accounts does not change.');
  assert.equal(words.button, 'Move 15.00');
  const back = gstMove({ date: '2026-03-31', from: '835', to: '820', carried: money('-600'), held: money('0'), difference: money('-600') }, names, 2);
  assert.match(back.found, /GST of 6\.00 to claim\. The opening balances hold 0\.00 on 835 GST unpaid\./);
});

test('a move of GST into closed books says what to open', () => {
  const money = (amount: string) => ({ amount, currency: 'NZD' });
  const move = { date: '2026-04-01', from: '2200', to: '2210', carried: money('100'), held: money('0'), difference: money('100') };
  assert.equal(gstShut(move), '');
  assert.match(gstShut({ ...move, closed: '2026-04-30' }), /closed through 30 Apr 2026.*1 Apr 2026.*before that day in Settings, Close the books/);
  const refused = new ApiError(400, 'refused', '', [{ code: 'closed_books', value: '2026-04-30' }]);
  assert.match(gstProblem(refused), /closed through 30 Apr 2026, so nothing was booked/);
});
