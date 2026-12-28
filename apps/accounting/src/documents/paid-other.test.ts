import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { judgeClearingAccount, judgeOtherAccount, judgeOtherDate, judgeOwedBack, readOtherPayment } from './paid-other.ts';

test('a payment with other money is read only with an id, a day, a code and whole cents above nothing', () => {
  const given = { id: randomUUID(), date: '2027-04-02', account: '900', amount: '4600' };
  assert.deepEqual(readOtherPayment({ ...given, more: 1 }), given);
  for (const change of [{ id: 'x' }, { date: '2027-02-30' }, { account: '' }, { account: 900 }, { amount: '0' }, { amount: '-1' }, { amount: '1.00' }, { amount: '1000000000000000' }, { amount: 4600 }]) {
    assert.equal(readOtherPayment({ ...given, ...change }), undefined, JSON.stringify(change));
  }
  assert.equal(readOtherPayment(undefined), undefined);
});

test('other money goes to equity or a plain liability, never a bank or an account with a role', () => {
  const account = { id: 'a', code: '900', name: 'Own money', type: 'equity', role: null, bank: false };
  const code = (change: object) => judgeOtherAccount({ ...account, ...change })?.refused[0]!.code;
  assert.equal(code({}), undefined);
  assert.equal(code({ type: 'liability' }), undefined);
  for (const change of [{ bank: true }, { type: 'asset' }, { type: 'expense' }, { type: 'income' }]) assert.equal(code(change), 'account');
  for (const role of ['tax', 'receivable', 'payable', 'tax_pending', 'fx_clearing']) assert.equal(code({ type: 'liability', role }), 'account', role);
  assert.equal(judgeOtherAccount(undefined)?.refused[0]!.code, 'unknown_account');
});

test('a refund through a gateway comes out of a gateway clearing account and no other', () => {
  const account = { id: 'a', code: '620', name: 'Clearing', type: 'asset', role: 'gateway_clearing', bank: false };
  const code = (change: object) => judgeClearingAccount({ ...account, ...change })?.refused[0]!.code;
  assert.equal(code({}), undefined);
  for (const change of [{ bank: true }, { role: null }, { role: 'receivable' }]) assert.equal(code(change), 'account');
  assert.equal(judgeClearingAccount(undefined)?.refused[0]!.code, 'unknown_account');
});

test('the day it was paid is after the opening date and not after today', () => {
  const code = (date: string, opened?: string) => judgeOtherDate(date, { opened, now: '2027-04-02' })?.refused[0]!.code;
  assert.equal(code('2027-04-02'), undefined);
  assert.equal(code('2027-04-03'), 'bad_date');
  assert.equal(code('2027-03-31', '2027-03-31'), 'bad_date');
  assert.equal(code('2027-04-01', '2027-03-31'), undefined);
});

test('a refund needs money owed back, in any currency', () => {
  const held = { account: 'a', code: 'S', tax: 15n, gross: 115n, creditedTax: 15n, creditedGross: 115n, dueGross: 0n, dueTax: 0n, unheld: false, written: false, pending: false };
  const invoice = { of: 'invoice' as const, currency: 'NZD', home: 'NZD', date: '2027-04-01', paid: 115n, released: 0n, openItem: false, dueSinceIssue: false, lines: [held] };
  const code = (change: object) => judgeOwedBack({ ...invoice, ...change })?.refused[0].code;
  assert.equal(code({}), undefined);
  assert.equal(code({ paid: 0n }), 'not_owed');
  assert.equal(code({ currency: 'USD', lines: [{ ...held, home: { tax: 25n, gross: 192n, creditedTax: 25n, creditedGross: 192n, dueGross: 0n, dueTax: 0n } }] }), undefined);
  assert.equal(code({ currency: 'USD' }), 'not_owed');
});
