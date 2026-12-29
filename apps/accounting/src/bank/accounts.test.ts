import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayAfter, isDate, today } from '../dates.ts';
import { judgeBankAccount, type NewBankAccount } from './accounts.ts';

const none = null as unknown as string;
const chart = { id: 'a', type: 'asset', role: null as string | null, currency: 'NZD', opened: '2026-03-31', shared: none, taken: false, payroll: false, used: false };
const given: NewBankAccount = {
  code: '100',
  label: 'Cheque',
  mapping: { skip: 0, date: { column: 'D', format: 'YYYY-MM-DD' }, amount: 'A', description: ['P'] },
};
const codes = (changed: Partial<NewBankAccount>, account: Partial<typeof chart> | null = {}) =>
  judgeBankAccount({ ...given, ...changed }, account ? { ...chart, ...account } : undefined).map(({ code }) => code);

test('a bank account is an asset or liability account, once, with lines after the opening balances', () => {
  assert.deepEqual(codes({}), []);
  assert.deepEqual(codes({ kind: 'term', firstDate: '2026-04-01' }, { type: 'liability' }), []);
  assert.deepEqual(codes({ firstDate: '2026-01-01' }, { opened: none }), []);
  assert.deepEqual(codes({}, { opened: none, shared: '2026-02-01' }), []);
  assert.deepEqual(codes({ firstDate: '2026-02-02' }, { opened: none, shared: '2026-02-01' }), ['first_date']);
  assert.deepEqual(codes({}, null), ['unknown_account']);
  assert.deepEqual(codes({}, { type: 'income' }), ['account_type']);
  assert.deepEqual(codes({}, { role: 'tax' }), ['account_type']);
  assert.deepEqual(codes({}, { taken: true }), ['account_taken']);
  assert.deepEqual(codes({}, { payroll: true }), ['payroll_account']);
  assert.deepEqual(codes({ label: 'a\nb', kind: 'savings' }), ['label', 'kind']);
  assert.deepEqual(codes({ firstDate: '2026-02-30' }), ['bad_date']);
  assert.deepEqual(codes({ firstDate: '2026-03-31' }), ['first_date']);
  assert.deepEqual(codes({ firstDate: '2026-04-02' }), ['first_date']);
  assert.deepEqual(codes({}, { opened: none }), ['first_date']);
});

test('a bank account is in the home currency, or in EUR or USD on an account with no postings', () => {
  assert.deepEqual(codes({ currency: 'NZD' }, { used: true }), []);
  assert.deepEqual(codes({ currency: 'USD' }), []);
  assert.deepEqual(codes({ currency: 'EUR' }, { type: 'liability' }), []);
  assert.deepEqual(codes({ currency: 'USD' }, { used: true }), ['account_used']);
  assert.deepEqual(codes({ currency: 'GBP' }), ['currency']);
  assert.deepEqual(codes({ currency: 'usd' }), ['currency']);
  assert.deepEqual(codes({ currency: 'USD' }, null), ['unknown_account']);
});

test('dates are real days, and today is the day in the time zone named', () => {
  assert.equal(dayAfter('2026-12-31'), '2027-01-01');
  assert.equal(dayAfter('2028-02-28'), '2028-02-29');
  assert.equal(today('Pacific/Auckland', new Date('2026-04-01T12:30:00Z')), '2026-04-02');
  assert.deepEqual(['2028-02-29', '2026-02-29', '1899-12-31', '2026-4-1'].map(isDate), [true, false, false, false]);
});

test('only an account in another currency is marked as one that can owe money', () => {
  assert.deepEqual(codes({ currency: 'USD', canOwe: true }), []);
  assert.deepEqual(codes({ canOwe: true }), ['can_owe']);
  assert.deepEqual(codes({ currency: 'NZD', canOwe: true }), ['can_owe']);
});
