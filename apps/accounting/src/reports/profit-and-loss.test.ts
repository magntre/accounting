import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportLines } from '../countries/nz/report-lines.ts';
import { profitAndLossCsv } from './export.ts';
import { lineOf } from './lines.ts';
import {
  buildProfitAndLoss,
  judgeRange,
  movement,
  yearEarlier,
  type PlacedAccount,
} from './profit-and-loss.ts';
import { dayBefore, readRange } from './trial-balance.ts';
import type { Read } from './trial-balance.ts';

const account = (code: string, type: string, reportLine: string | null = null): PlacedAccount => ({
  id: code,
  code,
  name: `Account ${code}`,
  type,
  ledgerAccount: `l${code}`,
  role: null,
  bank: false,
  reportLine,
});

const chart = [
  account('100', 'asset'),
  account('400', 'income'),
  account('410', 'income', 'interest_received'),
  account('500', 'expense', 'purchases'),
  account('600', 'expense', 'rental_payments'),
  account('610', 'expense', 'salaries'),
  account('620', 'expense', 'depreciation'),
  account('630', 'expense'),
  account('640', 'expense', 'income_tax'),
  account('650', 'expense', 'gone'),
];

const row = (code: string, net: bigint, currency = 'NZD') => ({
  account_id: `l${code}`,
  external_id: `k${code}`,
  currency,
  debits: String(net > 0n ? net : 0n),
  credits: String(net < 0n ? -net : 0n),
});

const read = (rows: Read['rows'], final = false): Read => ({ rows, final, oneMoment: true, lockedThrough: '' });

const year = [
  row('100', 500n),
  row('400', -8_000_000n),
  row('600', 1_200_000n),
  row('610', 3_000_000n),
  row('620', 150_000n),
  row('630', 680_000n),
];

test('the worked year of the plan comes to its profit, to the cent', () => {
  const net = movement(read([]), read(year));
  const report = buildProfitAndLoss(chart, reportLines, 'NZD', net, null);
  const totals = Object.fromEntries(report.sections.map(({ key, amount }) => [key, amount.amount]));
  assert.deepEqual(totals, { sales: '8000000', direct_costs: '0', other_income: '0', expenses: '5030000', income_tax: '0' });
  assert.equal(report.netProfit.amount.amount, '2970000');
  assert.equal(report.netProfit.earlier, null);
  assert.deepEqual(
    report.sections[3].lines.map(({ box, amount }) => [box, amount.amount]),
    [['13', '150000'], ['18', '1200000'], ['22', '3000000'], ['24', '680000']],
  );
});

test('a range is the balance at its end less the balance before it, and income tax comes after net profit', () => {
  const start = read([row('400', -1_000n), row('500', 300n)]);
  const end = read([row('400', -5_000n), row('500', 1_300n), row('410', -40n), row('640', 700n), row('650', 5n)]);
  const report = buildProfitAndLoss(chart, reportLines, 'NZD', movement(start, end), movement(read([]), start));
  assert.equal(report.grossProfit.amount.amount, '3000');
  assert.equal(report.grossProfit.earlier?.amount, '700');
  assert.equal(report.grossProfit.change?.amount, '2300');
  assert.equal(report.netProfit.amount.amount, '3035');
  assert.equal(report.netProfitAfterTax.amount.amount, '2335');
  assert.deepEqual(report.sections[3].lines.map(({ key }) => key), ['other_expenses']);
});

test('a foreign balance is listed and left out of the totals', () => {
  const net = movement(read([]), read([row('400', -900n, 'USD'), row('100', 3n, 'USD')]));
  const report = buildProfitAndLoss(chart, reportLines, 'NZD', net, null);
  assert.equal(report.netProfit.amount.amount, '0');
  assert.deepEqual(
    report.unconverted.map(({ code, currency, debit, credit }) => [code, currency, debit, credit?.amount]),
    [['400', 'USD', null, '900']],
  );
  const csv = profitAndLossCsv({
    ...report,
    from: '2027-04-01',
    to: '2028-03-31',
    comparedWith: null,
    currency: 'NZD',
    decimals: 2,
    oneMoment: true,
    final: true,
    changedWhileReading: true,
    unsettled: { count: 0, postings: [] },
  });
  assert.match(csv, /\r\n,,,,Net profit before tax,NZD,0\.00,,,the books changed while they were read\r\n/);
  assert.match(csv, /\r\nnot converted,,,400,Account 400,USD,9\.00,,,"credit, not in the totals"\r\n/);
  const before = buildProfitAndLoss(chart, reportLines, 'NZD', new Map(), net);
  assert.deepEqual(before.unconverted.map(({ code, yearEarlier }) => [code, yearEarlier]), [['400', true]]);
});

test('an account without a chosen line takes one from its role, else from its type', () => {
  const line = (type: string, role: string | null, bank = false, reportLine: string | null = null) =>
    lineOf({ type, role, bank, reportLine }, reportLines);
  assert.equal(line('asset', 'receivable'), 'receivables');
  assert.equal(line('liability', 'payable'), 'payables');
  assert.equal(line('liability', 'tax_pending'), 'tax_payable');
  assert.equal(line('asset', null, true), 'bank');
  assert.equal(line('liability', null, true), 'current_loans');
  assert.equal(line('equity', 'opening_balances'), 'equity');
  assert.equal(line('asset', 'receivable', false, 'shares'), 'shares');
});

test('the day before and the day a year earlier keep to the calendar', () => {
  assert.equal(dayBefore('2028-03-01'), '2028-02-29');
  assert.equal(yearEarlier('2028-02-29'), '2027-02-28');
  assert.equal(yearEarlier('2029-02-28'), '2028-02-29');
  assert.equal(yearEarlier('2028-02-28'), '2027-02-28');
  assert.equal(yearEarlier('2028-03-31'), '2027-03-31');
});

test('opening income and expense are never split', () => {
  const history = [{ startsOn: '2027-01-01', balanceMonth: 3 }];
  const opening = { date: '2027-09-30', profit: true };
  const code = (from: string, to = '2028-03-31', given = opening, balance = history) =>
    judgeRange({ from, to }, given, balance)?.refused[0].code;
  assert.equal(code('2027-04-01'), undefined);
  assert.equal(code('2027-10-01'), undefined);
  assert.equal(code('2027-09-30'), 'opening_split');
  assert.equal(code('2027-07-01'), 'opening_split');
  assert.equal(code('2026-04-01'), 'opening_split');
  assert.equal(code('2027-04-01', '2027-09-29'), 'before_opening');
  assert.equal(code('2027-04-01', '2028-03-31', opening, []), 'no_balance_date');
  assert.equal(code('2027-07-01', '2028-03-31', { ...opening, profit: false }), undefined);
  assert.equal(judgeRange({ from: '2000-01-01', to: '2000-12-31' }, undefined, []), undefined);
});

test('the start is read again until it holds still, and a change that does not stop is said', async () => {
  const reads = (balances: bigint[], final = false) => {
    const asked: string[] = [];
    const give = async (date: string) => {
      asked.push(date);
      return read([row('400', date === '2027-03-31' ? balances.shift()! : -9n)], final);
    };
    return { asked, done: readRange(give, { from: '2027-04-01', to: '2027-04-30' }) };
  };
  const still = reads([1n, 1n]);
  assert.equal((await still.done).changed, false);
  assert.deepEqual(still.asked, ['2027-03-31', '2027-04-30', '2027-03-31']);
  const once = reads([1n, 2n, 2n]);
  assert.equal((await once.done).changed, false);
  assert.equal(once.asked.length, 5);
  assert.equal((await reads([1n, 2n, 3n]).done).changed, true);
  const locked = reads([1n], true);
  await locked.done;
  assert.equal(locked.asked.length, 2);
});
