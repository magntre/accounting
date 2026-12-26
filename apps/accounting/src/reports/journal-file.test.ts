import assert from 'node:assert/strict';
import { test } from 'node:test';
import { balanceDays, journalOrder, journalRows, trialBalanceRows } from './journal-file.ts';
import type { JournalLine } from './journal-walk.ts';

const money = (minor: bigint) => String(minor);
const unit = (currency: string) => currency;
const accounts = [
  { ledgerAccount: 'b', code: '100', name: 'Bank' },
  { ledgerAccount: 's', code: '400', name: 'Sales' },
];
const line = (account: string, date: string, side: JournalLine['side'], amount: string): JournalLine => ({
  account_id: account,
  entry_id: date,
  entry_external_id: `acc:${date}`,
  posting_date: date,
  side,
  amount,
  currency: 'NZD',
});
const lines = [
  line('s', '2027-04-02', 'SIDE_CREDIT', '200'),
  line('b', '2027-04-02', 'SIDE_DEBIT', '200'),
  line('s', '2027-03-31', 'SIDE_CREDIT', '500'),
  line('b', '2027-03-31', 'SIDE_DEBIT', '500'),
];

test('the journal is by date, the debit of an entry first, with names and what was said of it', () => {
  const said = [{ key: 'acc:2027-03-31', description: 'deposit', contacts: 'Example Customer', documents: 'invoice INV-7' }];
  assert.deepEqual(journalRows(journalOrder(lines, accounts), accounts, said, money, unit).slice(0, 3), [
    ['2027-03-31', '2027-03-31', '100', 'Bank', 'deposit', 'Example Customer', 'invoice INV-7', 'NZD', '500', ''],
    ['2027-03-31', '2027-03-31', '400', 'Sales', 'deposit', 'Example Customer', 'invoice INV-7', 'NZD', '', '500'],
    ['2027-04-02', '2027-04-02', '100', 'Bank', '', '', '', 'NZD', '200', ''],
  ]);
});

test('balances are of each year end since the first entry, and of the day of the export', () => {
  const history = [{ startsOn: '1900-01-01', balanceMonth: 3 }];
  const days = balanceDays('2025-07-01', '2027-05-10', history);
  assert.deepEqual(days, ['2026-03-31', '2027-03-31', '2027-05-10']);
  assert.deepEqual(balanceDays('2027-05-10', '2027-05-10', history), ['2027-05-10']);
  assert.deepEqual(balanceDays('2025-07-01', '2027-05-10', []), ['2027-05-10']);
  const undone = [...lines, line('b', '2027-04-03', 'SIDE_CREDIT', '700')];
  assert.deepEqual(trialBalanceRows(undone, accounts, ['2027-05-10'], money, unit), [
    ['2027-05-10', '400', 'Sales', 'NZD', '', '700'],
  ]);
  assert.deepEqual(trialBalanceRows(lines, accounts, days, money, unit), [
    ['2027-03-31', '100', 'Bank', 'NZD', '500', ''],
    ['2027-03-31', '400', 'Sales', 'NZD', '', '500'],
    ['2027-05-10', '100', 'Bank', 'NZD', '700', ''],
    ['2027-05-10', '400', 'Sales', 'NZD', '', '700'],
  ]);
});
