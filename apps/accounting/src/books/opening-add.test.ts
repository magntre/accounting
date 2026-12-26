import assert from 'node:assert/strict';
import test from 'node:test';
import { agreement } from '../posting-commands.ts';
import { homeRows, openedAlready, type Posted } from './opening-add.ts';
import type { OpeningLine } from './opening-balances.ts';

const row = (at: number, currency: string) => ({ row: at, fields: { code: '190', debit: '1.00', credit: '', currency } });

test('only a row in another currency is added', () => {
  const refused = homeRows([row(2, 'USD'), row(3, ''), row(4, 'NZD')], 'NZD');
  assert.deepEqual(refused.map((one) => [one.row, one.column, one.code]), [[3, 'currency', 'currency'], [4, 'currency', 'currency']]);
});

const accounts = [
  { id: 'money', code: '190', role: null, foreignCurrency: 'USD' },
  { id: 'owed', code: '610', role: 'receivable', foreignCurrency: null },
  { id: 'held', code: '620', role: 'gateway_clearing', foreignCurrency: null },
];
const line = (account: string): OpeningLine => ({
  account, side: 'debit', amount: 100n, currency: 'USD', held: { code: account, home: 160n },
});
const refusedFor = (account: string, ...posted: Posted[]) =>
  openedAlready([line(account), { account: 'other', side: 'credit', amount: 160n }], accounts, posted).map(({ code }) => code);
const posted = (account: string, currency: string, opening = false) => ({ account, currency, opening });

test('a foreign bank account with any posting gets no opening balance', () => {
  assert.deepEqual(refusedFor('money'), []);
  assert.deepEqual(refusedFor('money', posted('money', 'USD')), ['opened']);
  assert.deepEqual(refusedFor('money', posted('owed', 'USD', true)), []);
});

test('receivable is refused only for a currency already in an opening entry', () => {
  assert.deepEqual(refusedFor('owed', posted('owed', 'NZD', true), posted('owed', 'USD'), posted('owed', 'EUR', true)), []);
  assert.deepEqual(refusedFor('owed', posted('owed', 'USD', true)), ['opened']);
});

test('a gateway clearing account is refused once it holds anything in that currency', () => {
  assert.deepEqual(refusedFor('held', posted('held', 'NZD', true), posted('held', 'EUR')), []);
  assert.deepEqual(refusedFor('held', posted('held', 'USD')), ['opened']);
});

test('booking needs the difference the dry run printed', () => {
  const owing = { difference: 160000n, currency: 'NZD' };
  assert.equal(agreement(owing, '1600.00').refusal, undefined);
  assert.equal(agreement(owing, '1600.00').flag, ' --difference=1600.00');
  assert.equal(agreement(owing, undefined).refusal?.refused[0].code, 'difference');
  assert.equal(agreement({ difference: 0n, currency: 'NZD' }, '0.00').refusal?.refused[0].code, 'difference');
});
