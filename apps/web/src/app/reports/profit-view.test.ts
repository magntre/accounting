import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import type { ProfitAndLoss } from '../../../../../libs/api/src/routes.ts';
import { profitView } from './profit-view.ts';
import { reportProblem } from './report-texts.ts';
import { generalLedgerExport, profitAndLoss, profitExport } from './reports-api.ts';

const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const figures = (amount: string) => ({ amount: money(amount), earlier: null, change: null });
const section = (key: string, amount: string, code: string) => ({
  key,
  ...figures(amount),
  lines: [{ key: `${key}-line`, name: `${key} line`, box: null, ...figures(amount), accounts: [{ code, name: `Account ${code}`, ...figures(amount) }] }],
});
const report: ProfitAndLoss = {
  from: '2025-04-01',
  to: '2026-03-31',
  comparedWith: null,
  months: [],
  currency: 'NZD',
  decimals: 2,
  sections: [section('sales', '100000', '4000'), { key: 'direct_costs', ...figures('0'), lines: [] }, section('expenses', '130000', '6100')],
  grossProfit: figures('100000'),
  netProfit: figures('-30000'),
  netProfitAfterTax: figures('-30000'),
  unconverted: [],
  oneMoment: true,
  final: false,
  changedWhileReading: false,
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
  uncoded: 0,
};

test('sections that hold something are listed with their accounts and totals, and a loss keeps its sign', () => {
  const view = profitView(report, false);
  const shut = profitView({ ...report, closedThrough: '2026-09-30' }, false);
  assert.ok(shut.title.endsWith('The books are closed through 30 Sep 2026. They can be opened again in Settings, Close the books.'), shut.title);
  assert.ok(!shut.notes.includes('The books are closed through 30 Sep 2026. They can be opened again in Settings, Close the books.'));
  assert.ok(profitView({ ...report, closedThrough: '2026-02-28' }, false).notes.includes('The books are closed through 28 Feb 2026. They can be opened again in Settings, Close the books.'));
  assert.deepEqual(
    view.rows.map((row) => `${row.kind} ${row.name} ${row.amount} ${row.code}`.trim()),
    [
      'section Sales',
      'line sales line 1,000.00',
      'account Account 4000 1,000.00 4000',
      'total Total sales 1,000.00',
      'result Gross profit 1,000.00',
      'section Expenses',
      'line expenses line 1,300.00',
      'account Account 6100 1,300.00 6100',
      'total Total expenses 1,300.00',
      'result Net profit −300.00',
    ],
  );
  assert.equal(view.title, '1 Apr 2025 to 31 Mar 2026. These figures may still change.');
  assert.equal(view.compared, false);
  assert.deepEqual([view.warnings, view.notes], [[], []]);
});

test('a column for each month is headed by its month, or by its days when cut, and a figure holds one for each', () => {
  const split = (amount: string, ...months: string[]) => ({ ...figures(amount), months: months.map((month) => money(month)) });
  const view = profitView(
    {
      ...report,
      months: [
        { from: '2025-04-15', to: '2025-04-30' },
        { from: '2025-05-01', to: '2025-05-31' },
        { from: '2025-06-01', to: '2025-06-10' },
      ],
      sections: [
        { key: 'sales', ...split('100000', '40000', '60000', '0'), lines: [{ key: 'sales-line', name: 'Fees', box: null, ...split('100000', '40000', '60000', '0'), accounts: [] }] },
      ],
      netProfit: split('-30000', '10000', '-40000', '0'),
    },
    false,
  );
  assert.deepEqual(view.months, ['15–30 Apr 2025', 'May 2025', '1–10 Jun 2025']);
  assert.deepEqual(view.rows.find((row) => row.name === 'Total sales')!.months, ['400.00', '600.00', '0.00']);
  const net = view.rows.find((row) => row.name === 'Net profit')!;
  assert.deepEqual([...net.months, net.amount], ['100.00', '−400.00', '0.00', '−300.00']);
});

test('months are asked for only when wanted, and every figure must hold them all', async () => {
  const asked = { from: report.from, to: report.to, compare: false, byMonth: true };
  assert.equal(profitExport(asked), '/api/reports/profit-and-loss/export?from=2025-04-01&to=2026-03-31&compare=false&byMonth=true');
  const read = (body: unknown) => profitAndLoss(new Api(async () => Response.json(body)), asked);
  const one = (amount: string) => ({ ...figures(amount), months: [money(amount)] });
  const whole: ProfitAndLoss = {
    ...report,
    months: [{ from: '2025-04-01', to: '2025-04-30' }],
    sections: [],
    grossProfit: one('1'),
    netProfit: one('1'),
    netProfitAfterTax: one('1'),
  };
  assert.equal((await read(whole)).months.length, 1);
  const uneven = { key: 'sales', ...one('1'), lines: [{ key: 'fees', name: 'Fees', box: null, ...figures('1'), accounts: [] }] };
  const open = [{ from: '2025-04-01' }];
  for (const change of [{ months: undefined }, { months: open }, { sections: [uneven] }, { netProfit: figures('1') }, { grossProfit: { ...figures('1'), months: [money('1', 'EUR')] } }]) {
    await assert.rejects(read({ ...whole, ...change }), { code: 'bad_answer' }, JSON.stringify(change));
  }
});

test('tax adds its own rows, and a comparison shows the earlier figure and the signed change', () => {
  const taxed = profitView(
    {
      ...report,
      comparedWith: { from: '2024-04-01', to: '2025-03-31' },
      sections: [...report.sections, section('income_tax', '500', '9000')],
      netProfit: { amount: money('-30000'), earlier: money('1000'), change: money('-31000') },
      netProfitAfterTax: { amount: money('-30500'), earlier: money('-8000'), change: money('-22500') },
      final: true,
    },
    true,
  );
  assert.deepEqual(
    taxed.rows.filter((row) => row.kind === 'result').map((row) => row.name),
    ['Gross profit', 'Net profit before tax', 'Net profit after tax'],
  );
  const net = taxed.rows.find((row) => row.name === 'Net profit before tax')!;
  assert.deepEqual([net.earlier, net.change], ['10.00', '−310.00']);
  assert.deepEqual(taxed.notes, ['Compared with 1 Apr 2024 to 31 Mar 2025.']);
  assert.equal(taxed.title, '1 Apr 2025 to 31 Mar 2026. Final: the ledger takes no more entries for this period.');
});

test('what is missing from the figures is said', () => {
  const view = profitView(
    {
      ...report,
      sections: [],
      changedWhileReading: true,
      oneMoment: false,
      unconverted: [{ code: '4900', name: 'Export sales', currency: 'EUR', decimals: 2, yearEarlier: true, debit: null, credit: money('5000', 'EUR') }],
    },
    true,
  );
  assert.equal(view.empty, false);
  assert.deepEqual(view.rows, []);
  assert.match(view.warnings[0]!, /Press Show/);
  assert.match(view.notes.join(' '), /nothing is compared.*one by one/);
  assert.deepEqual(
    view.unconverted.map((other) => `${other.name}: ${other.balance}`),
    ['4900 Export sales, a year earlier: 50.00 EUR credit'],
  );
  assert.equal(profitView({ ...report, sections: [] }, false).empty, true);
});

test('bank lines not coded in the period are said beside the figures', () => {
  assert.deepEqual([0, 1, 3].map((uncoded) => profitView({ ...report, uncoded }, false).uncoded), [
    '',
    '1 bank line in this period is not coded yet, so its money is not in these figures.',
    '3 bank lines in this period are not coded yet, so their money is not in these figures.',
  ]);
});

test('asked without a period, the report is the one the server chose, days and all', async () => {
  const paths: string[] = [];
  const read = (body: unknown) =>
    profitAndLoss(
      new Api(async (path) => {
        paths.push(path);
        return Response.json(body);
      }),
      { from: '', to: '', compare: false },
    );
  assert.equal((await read(report)).from, report.from);
  assert.deepEqual(paths, ['/api/reports/profit-and-loss?compare=false']);
  await assert.rejects(read({ ...report, from: undefined }), ApiError);
  await assert.rejects(read({ ...report, to: 'today' }), ApiError);
  const unknown = new ApiError(400, 'invalid', '', [{ code: 'no_balance_date' }]);
  assert.match(reportProblem(unknown, false), /current financial year is not known/);
  assert.match(reportProblem(unknown), /this period cannot be shown/);
});

test('the report is asked with its period and comparison, and one not as agreed is a bad answer', async () => {
  const asked = { from: report.from, to: report.to, compare: true };
  const paths: string[] = [];
  const read = (body: unknown) =>
    profitAndLoss(
      new Api(async (path) => {
        paths.push(path);
        return Response.json(body);
      }),
      asked,
    );
  assert.equal((await read(report)).to, report.to);
  assert.equal(paths[0], '/api/reports/profit-and-loss?from=2025-04-01&to=2026-03-31&compare=true');
  assert.equal(profitExport(asked), '/api/reports/profit-and-loss/export?from=2025-04-01&to=2026-03-31&compare=true');
  const [sales] = report.sections;
  const other = { code: '4900', name: 'Export sales', currency: 'EUR', decimals: 2, yearEarlier: false, debit: null, credit: money('5000', 'EUR') };
  assert.equal((await read({ ...report, unconverted: [other], grossProfit: figures('1'.repeat(30)) })).unconverted.length, 1);
  const wrong = [
    { from: '2025-04-02' },
    { to: '2026-03-30' },
    { comparedWith: { from: 5 } },
    { unsettled: { count: 0, postings: 'none' } },
    { sections: undefined },
    { uncoded: undefined },
    { sections: [{ ...sales, amount: money('1.5') }] },
    { sections: [{ ...sales, lines: [{ ...sales!.lines[0], accounts: undefined }] }] },
    { netProfit: undefined },
    { grossProfit: { ...report.grossProfit, earlier: money('1', 'EUR') } },
    { unconverted: undefined },
    { unsettled: { count: 0 } },
    { netProfitAfterTax: undefined },
    { sections: [{ ...sales, amount: money('1'.repeat(31)) }] },
    { decimals: 9 },
    { comparedWith: undefined },
    { oneMoment: undefined },
    { final: undefined },
    { changedWhileReading: undefined },
    { unconverted: [{ ...other, debit: money('1', 'NZD') }] },
    { unconverted: [{ ...other, decimals: 9 }] },
  ];
  for (const change of wrong) {
    await assert.rejects(read({ ...report, ...change }), { code: 'bad_answer' }, JSON.stringify(change));
  }
});

test('a period the books cannot give says what to do', () => {
  const refused = (code: string) => reportProblem(new ApiError(409, 'conflict', '', [{ code }]));
  assert.match(refused('before_opening'), /later/);
  assert.match(refused('opening_split'), /after the opening date/);
  assert.match(refused('no_balance_date'), /balance date/);
  assert.match(refused('too_many_months'), /12 months/);
  assert.match(refused('too_large_for_months'), /Untick/);
  assert.match(refused('no_months_in_imported_year'), /imported year/);
});

test('the general ledger is downloaded for the dates shown', () => {
  assert.equal(generalLedgerExport({ from: '2025-04-01', to: '2026-03-31' }), '/api/reports/general-ledger/export?from=2025-04-01&to=2026-03-31');
});
