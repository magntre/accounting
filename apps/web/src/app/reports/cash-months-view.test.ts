import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CashMonths, Money } from '../../../../../libs/api/src/routes.ts';
import { ApiError, type Api } from '../api.ts';
import { cashMonthsView } from './cash-months-view.ts';
import { reportProblem } from './report-texts.ts';
import { cashMonths, cashMonthsExport } from './reports-api.ts';

const nzd = (...amounts: string[]): Money[] => amounts.map((amount) => ({ amount, currency: 'NZD' }));
const one = (amount: string) => nzd(amount)[0]!;

const report: CashMonths = {
  from: '2026-04-01',
  to: '2026-05-31',
  currency: 'NZD',
  decimals: 2,
  months: [{ from: '2026-04-01', to: '2026-04-30' }, { from: '2026-05-01', to: '2026-05-31' }],
  accounts: [{ code: '1000', name: 'Cheque' }, { code: '1010', name: 'Card' }],
  start: nzd('10000', '60000'),
  opened: nzd('0', '0'),
  between: nzd('0', '0'),
  exchanged: nzd('0', '0'),
  moneyIn: { rows: [{ code: '4000', name: 'Sales', months: nzd('80000', '0'), total: one('80000') }], total: { months: nzd('80000', '0'), total: one('80000') } },
  moneyOut: { rows: [{ code: '6000', name: 'Rent', months: nzd('30000', '30000'), total: one('60000') }], total: { months: nzd('30000', '30000'), total: one('60000') } },
  end: nzd('60000', '30000'),
  unconverted: ['USD'],
  uncoded: 0,
  changedWhileReading: false,
  unsettled: { count: 0, postings: [] },
  final: false,
  closedThrough: null,
};

test('each month runs from the cash at the start through money in and out to what is left', () => {
  const view = cashMonthsView(report);
  assert.equal(view.title, '1 Apr 2026 to 31 May 2026. These figures may still change.');
  assert.equal(view.accounts, 'The money in Cheque, Card.');
  assert.deepEqual(view.months, ['Apr 2026', 'May 2026']);
  assert.deepEqual(view.rows.map((row) => [row.name, ...row.months, row.amount]), [
    ['At the start', '100.00', '600.00', '100.00'],
    ['Money in', ''],
    ['Sales', '800.00', '0.00', '800.00'],
    ['Total money in', '800.00', '0.00', '800.00'],
    ['Money out', ''],
    ['Rent', '300.00', '300.00', '600.00'],
    ['Total money out', '300.00', '300.00', '600.00'],
    ['At the end', '600.00', '300.00', '300.00'],
  ].map((cells) => (cells.length === 2 ? [cells[0], cells[1]] : cells)));
  assert.deepEqual(view.rows.filter((row) => row.code).map((row) => row.code), ['4000', '6000']);
  assert.deepEqual([view.still, view.unconverted, view.warnings], ['', 'Money in USD is not in these figures.', []]);
  assert.deepEqual([0, 1, 3].map((uncoded) => cashMonthsView({ ...report, uncoded }).uncoded), [
    '',
    '1 bank line in this period is not coded yet, so its money is not in these figures.',
    '3 bank lines in this period are not coded yet, so their money is not in these figures.',
  ]);
});

test('one month has one column, and opening balances have their own line', () => {
  const view = cashMonthsView({
    ...report,
    months: report.months.slice(0, 1),
    start: nzd('0'),
    opened: nzd('10000'),
    moneyIn: { rows: [], total: { months: nzd('0'), total: one('0') } },
    moneyOut: { rows: [], total: { months: nzd('0'), total: one('0') } },
    end: nzd('10000'),
  });
  assert.deepEqual([view.months, view.heading], [[], 'Amount']);
  assert.deepEqual(view.rows.map((row) => [row.name, row.amount]), [['At the start', '0.00'], ['Opening balances entered', '100.00'], ['At the end', '100.00']]);
  assert.equal(view.still, 'No money came in or went out in these days.');
});

test('money between your own accounts has a row of its own, apart from both totals', () => {
  const view = cashMonthsView({ ...report, between: nzd('-10000', '10000'), exchanged: nzd('0', '-5000') });
  assert.deepEqual(view.rows.slice(1, 3).map((row) => [row.name, ...row.months, row.amount]), [
    ['On its way between your accounts', '−100.00', '100.00', '0.00'],
    ['Moved to or from your accounts in other currencies', '0.00', '−50.00', '−50.00'],
  ]);
});

test('without a bank account there is no table, and a read that moved is said', () => {
  const view = cashMonthsView({ ...report, accounts: [], changedWhileReading: true });
  assert.deepEqual([view.rows, view.still], [[], '']);
  assert.match(view.accounts, /No bank account in NZD is set up/);
  assert.deepEqual(view.warnings, ['Something was booked while this was read. Press Show to read it again.']);
});

test('refused bookings, closed books and a final period are said', () => {
  const postings = [{ state: 'refused' }] as CashMonths['unsettled']['postings'];
  const view = cashMonthsView({ ...report, unsettled: { count: 1, postings }, closedThrough: '2026-05-31' });
  assert.deepEqual(view.warnings, ['1 booking refused by the ledger is not in these figures. See Refused bookings, from Summary.']);
  assert.match(view.title, /The books are closed through 31 May 2026\./);
  assert.match(cashMonthsView({ ...report, final: true }).title, /Final: the ledger takes no more entries for this period\.$/);
});

test('the report is asked for by its dates, and an answer with a column short is refused', async () => {
  const asked: string[] = [];
  const api = (body: unknown) => ({ get: async (path: string) => (asked.push(path), body) }) as unknown as Api;
  assert.equal(await cashMonths(api(report), { from: '2026-04-01', to: '2026-05-31' }), report);
  assert.equal(await cashMonths(api(report), { from: '', to: '' }), report);
  assert.deepEqual(asked, ['/api/reports/cash-months?from=2026-04-01&to=2026-05-31', '/api/reports/cash-months']);
  assert.equal(cashMonthsExport({ from: '2026-04-01', to: '2026-05-31' }), '/api/reports/cash-months/export?from=2026-04-01&to=2026-05-31');
  await assert.rejects(cashMonths(api({ ...report, end: nzd('60000') }), { from: '', to: '' }), ApiError);
  await assert.rejects(cashMonths(api(report), { from: '2026-05-01', to: '2026-05-31' }), ApiError);
  await assert.rejects(cashMonths(api({ ...report, currency: 'AUD' }), { from: '', to: '' }), ApiError);
  const short = { ...report.moneyOut.rows[0]!, months: nzd('60000') };
  for (const moneyOut of [{ ...report.moneyOut, rows: [short] }, { ...report.moneyOut, total: { months: nzd('60000'), total: one('60000') } }]) {
    await assert.rejects(cashMonths(api({ ...report, moneyOut }), { from: '', to: '' }), ApiError);
  }
  await assert.rejects(cashMonths(api({ ...report, moneyIn: undefined }), { from: '', to: '' }), ApiError);
  for (const column of [{ between: nzd('0') }, { between: undefined }, { exchanged: nzd('0') }, { exchanged: undefined }, { uncoded: undefined }]) {
    await assert.rejects(cashMonths(api({ ...report, ...column }), { from: '', to: '' }), ApiError);
  }
  assert.match(reportProblem(new ApiError(429, 'too_many_requests', '')), /busy with another report/);
});
