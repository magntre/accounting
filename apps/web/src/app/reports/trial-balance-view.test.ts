import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trialBalanceView } from './trial-balance-view.ts';

const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const row = { code: '1000', name: 'Everyday account', type: null, ledgerKey: 'a', currency: 'NZD', decimals: 2, debit: money('100'), credit: null };
const total = { currency: 'NZD', decimals: 2, debits: money('100'), credits: money('100'), balanced: true, home: true };
const report = { date: '2026-03-31', currency: 'NZD', oneMoment: true, final: false, lockedThrough: '', accounts: [row], totals: [total], unsettled: { count: 0, postings: [] }, closedThrough: null };

test('each currency has its own rows and total, and an account outside the chart is still listed', () => {
  const foreign = { ...row, code: null, name: null, ledgerKey: 'b', currency: 'XTS', decimals: null, debit: null, credit: money('1500', 'XTS') };
  const view = trialBalanceView({
    ...report,
    accounts: [row, foreign],
    totals: [total, { ...total, currency: 'XTS', decimals: null, debits: money('0', 'XTS'), credits: money('1500', 'XTS'), balanced: false }],
  });
  assert.deepEqual(view.tables.map(({ caption, rows, debits, credits }) => [caption, rows.map(({ name, debit, credit }) => [name, debit, credit]), debits, credits]), [
    ['Amounts in NZD', [['Everyday account', '1.00', '']], '1.00', '1.00'],
    ['Amounts in XTS, in its smallest unit', [['Not in the chart, system reference b', '', '1,500']], '0', '1,500'],
  ]);
  assert.deepEqual(view.tables.map(({ wrong }) => wrong !== ''), [false, true]);
});

test('the home currency is listed first', () => {
  const totals = ['EUR', 'NZD', 'USD'].map((currency) => ({ ...total, currency, home: currency === 'NZD' }));
  assert.deepEqual(trialBalanceView({ ...report, totals }).tables.map(({ currency }) => currency), ['NZD', 'EUR', 'USD']);
});

test('the report says what its figures depend on', () => {
  const plain = trialBalanceView(report);
  assert.match(plain.title, /may still change/);
  assert.deepEqual([plain.warnings, plain.empty, plain.tables[0]?.wrong, plain.tables[0]?.unchecked], [[], false, '', '']);
  const doubtful = trialBalanceView({ ...report, oneMoment: false, accounts: [], totals: [{ ...total, balanced: null }], unsettled: { count: 2, postings: [] } });
  assert.equal(doubtful.empty, true);
  assert.match(doubtful.warnings[0]!, /^2 bookings are not in these figures\. Not all of them could be checked/);
  assert.match(doubtful.warnings[1]!, /Show it again/);
  assert.match(doubtful.tables[0]!.unchecked, /not checked/);
  const onTheWay = trialBalanceView({ ...report, unsettled: { count: 1, postings: [{ key: 'k', date: '2026-03-30', state: 'pending', refusal: null }] } });
  assert.deepEqual(onTheWay.warnings, []);
  assert.match(onTheWay.waiting, /^1 booking is still on the way/);
  const shut = trialBalanceView({ ...report, closedThrough: '2026-09-30' });
  assert.ok(shut.title.endsWith('The books are closed through 30 Sep 2026. They can be opened again in Settings, Close the books.'), shut.title);
  assert.equal(shut.closed, '');
  assert.equal(trialBalanceView({ ...report, closedThrough: '2026-02-28' }).closed, 'The books are closed through 28 Feb 2026. They can be opened again in Settings, Close the books.');
  assert.match(trialBalanceView({ ...report, final: true, lockedThrough: '2026-03-31' }).title, /Final: the ledger takes no more entries for this day/);
});
