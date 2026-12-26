import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BalanceSheet, Owed } from '../../../../libs/api/src/routes.ts';
import { bankBookedLater, bookedLater, type LateRow } from './booked-later.ts';
import { balanceSheetCsv, owedCsv } from './export.ts';

const row = (kind: string, date: string, debit: string, more: Partial<LateRow> = {}): LateRow => ({
  account: 'bank',
  role: null,
  bank: true,
  code: '1000',
  name: 'Cheque',
  date,
  bookedOn: '2026-04-01',
  kind,
  currency: 'NZD',
  debit,
  ...more,
});

const nzd = (amount: string) => ({ amount, currency: 'NZD' });

test('what left the bank before the date and was booked after it is listed with its total', () => {
  const found = bankBookedLater([row('bank', '2026-03-28', '-23000'), row('bank', '2026-03-30', '115000')]);
  assert.deepEqual(found, [
    {
      code: '1000',
      name: 'Cheque',
      entries: [
        { date: '2026-03-28', bookedOn: '2026-04-01', kind: 'bank', amount: nzd('-23000') },
        { date: '2026-03-30', bookedOn: '2026-04-01', kind: 'bank', amount: nzd('115000') },
      ],
      totals: [nzd('92000')],
    },
  ]);
});

test('what is owed by the business counts a credit as more', () => {
  const found = bookedLater([row('bill', '2026-03-25', '-57500')], true);
  assert.deepEqual(found?.totals, [nzd('57500')]);
});

test('each currency has its own total, in order of the currency', () => {
  const rows = [row('bank', '2026-03-28', '100', { currency: 'USD' }), row('bank', '2026-03-29', '200')];
  assert.deepEqual(bookedLater(rows, false)?.totals, [nzd('200'), { amount: '100', currency: 'USD' }]);
});

test('nothing is listed when nothing was booked later, or a posting moved nothing', () => {
  assert.equal(bookedLater([], false), undefined);
  assert.equal(bookedLater([row('journal', '2026-03-31', '0')], false), undefined);
  assert.deepEqual(bankBookedLater([row('journal', '2026-03-31', '230000', { bank: false, role: 'payable' })]), []);
});

test('the downloaded files list what was booked later, with both dates', () => {
  const late = { date: '2024-06-20', bookedOn: '2024-07-01', kind: 'coding', amount: { amount: '-11500', currency: 'NZD' } };
  const empty = { contacts: [], totals: [], control: [] };
  const frame = { unsettled: { count: 0, postings: [] }, final: true, oneMoment: true };
  const owed = owedCsv({ ...frame, receivable: empty, payable: { ...empty, bookedLater: { entries: [late], totals: [] } } } as unknown as Owed);
  assert.equal(owed.split('\r\n')[1], 'owed by us,Booked later: coding,,2024-06-20,,NZD,,,,,,-115.00,,"booked on 2024-07-01, after the date of this report"');
  const figure = { amount: { amount: '0', currency: 'NZD' }, earlier: null, change: null };
  const sheet = balanceSheetCsv({
    ...frame,
    currency: 'NZD',
    sections: [],
    unconverted: [],
    converted: [],
    difference: figure,
    bookedLater: [{ code: '090', name: 'Bank', entries: [late], totals: [] }],
  } as unknown as BalanceSheet);
  assert.equal(sheet.trimEnd().split('\r\n').at(-1), 'booked later,coding dated 2024-06-20,,090,Bank,NZD,-115.00,,,"booked on 2024-07-01, after the date of this report"');
});
