import type { Page } from '@playwright/test';
import type { AccountLinesPage, BalanceSheet, FxPosition, ProfitAndLoss, TrialBalance, TrialBalanceAccount, BankReconciliation } from '../../../libs/api/src/routes.ts';

const money = (amount: string) => ({ amount, currency: 'NZD' });

const account = (code: string, name: string, debit: string | null, credit: string | null): TrialBalanceAccount => ({
  code,
  name,
  type: null,
  ledgerKey: code,
  currency: 'NZD',
  decimals: 2,
  debit: debit === null ? null : money(debit),
  credit: credit === null ? null : money(credit),
});

const report = (date: string): TrialBalance => ({
  date,
  currency: 'NZD',
  oneMoment: true,
  final: false,
  lockedThrough: '',
  accounts: [
    account('1000', 'Everyday account', '1843000', null),
    account('2000', 'Money owed to suppliers', null, '312550'),
    account('3000', 'Retained earnings', null, '123456789012'),
    account('6100', 'Rent', '123455258562', null),
  ],
  totals: [{ currency: 'NZD', decimals: 2, debits: money('123457101562'), credits: money('123457101562'), balanced: true, home: true }],
  unsettled: { count: 1, postings: [{ key: 'invoice:1', date: '2026-03-30', state: 'pending', refusal: null }] },
  closedThrough: '2026-03-31',
});

const lines = (code: string, from: string, to: string): AccountLinesPage => ({
  account: { code, name: 'Everyday account', type: 'asset' },
  from,
  to,
  balanceBefore: [{ currency: 'NZD', decimals: 2, debit: money('425000'), credit: null }],
  balanceAtEnd: [{ currency: 'NZD', decimals: 2, debit: null, credit: money('123453033562') }],
  changedWhileReading: false,
  lines: [
    { date: '2026-03-02', entryId: 'e1', key: 'opening', kind: 'opening', description: null, bankLineId: null, contact: null, note: null, documents: [], decimals: 2, debit: money('1800000'), credit: null },
    { date: '2026-03-18', entryId: 'e2', key: 'bank:1', kind: 'bank', description: 'PAYMENT RIMU SUPPLIES', bankLineId: 'l1', contact: null, note: null, documents: [{ id: 'd1', kind: 'bill', number: 'B-204', party: 'Rimu Supplies' }], decimals: 2, debit: null, credit: money('123455258562') },
  ],
  next: null,
  final: false,
  lockedThrough: '',
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
});

const figures = (amount: string, earlier: string, change: string) => ({ amount: money(amount), earlier: money(earlier), change: money(change) });

const section = (key: string, name: string, code: string, account: string, amount: ReturnType<typeof figures>) => ({
  key,
  ...amount,
  lines: [{ key, name, box: null, ...amount, accounts: [{ code, name: account, ...amount }] }],
});

const profit = (from: string, to: string): ProfitAndLoss => ({
  from,
  to,
  comparedWith: { from: '2024-04-01', to: '2025-03-31' },
  months: [],
  currency: 'NZD',
  decimals: 2,
  sections: [
    section('sales', 'Sales of services', '4000', 'Consulting fees', figures('128430000', '98000000', '30430000')),
    section('expenses', 'Premises', '6100', 'Rent', figures('2400000', '2500000', '-100000')),
  ],
  grossProfit: figures('128430000', '98000000', '30430000'),
  netProfit: figures('126030000', '95500000', '30530000'),
  netProfitAfterTax: figures('126030000', '95500000', '30530000'),
  unconverted: [],
  oneMoment: true,
  final: false,
  changedWhileReading: false,
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
  uncoded: 3,
});

const sheet = (date: string): BalanceSheet => {
  const nothing = figures('0', '0', '0');
  return {
    date,
    comparedWith: '2025-03-31',
    currency: 'NZD',
    decimals: 2,
    sections: [
      section('assets', 'Money in the bank', '1000', 'Everyday account', figures('98400000', '71200000', '27200000')),
      section('liabilities', 'Owed to suppliers', '2000', 'Money owed to suppliers', figures('3125500', '2900000', '225500')),
      section('equity', 'Retained earnings', '3000', 'Owner funds', figures('95274500', '68300000', '26974500')),
    ],
    difference: nothing,
    unconverted: [],
    converted: [],
    oneMoment: true,
    final: false,
    changedWhileReading: false,
    unsettled: { count: 0, postings: [] },
    closedThrough: null,
    uncoded: 3,
  };
};

const position = (date: string): FxPosition => {
  const row = (kind: 'account' | 'payable', code: string, name: string, difference: string) => ({
    kind,
    code,
    name,
    currency: 'USD',
    decimals: 2,
    balance: { amount: '1460000', currency: 'USD' },
    carried: money('2400000'),
    rate: '1.65412345',
    quote: 'home_per_foreign' as const,
    rateDate: '2026-03-30',
    source: 'entered by hand',
    value: money('2415020'),
    difference: money(difference),
  });
  return {
    date,
    currency: 'NZD',
    rows: [row('account', '1010', 'US dollar account', '15020'), row('payable', '2000', 'Money owed to suppliers', '-15020')],
    difference: money('0'),
    unsettled: { count: 0, postings: [] },
    closedThrough: null,
  };
};

const reconciliation = (account: string, date: string): BankReconciliation => ({
  date,
  account: { id: account, code: '1000', label: 'Everyday account' },
  currency: 'NZD',
  decimals: 2,
  reconciled: null,
  books: money('89900'),
  statement: { amount: money('125300'), from: 'typed' },
  difference: money('35400'),
  groups: [
    { why: 'uncoded', total: money('-4600'), items: [{ date: '2026-03-30', otherDate: null, description: 'HARBOUR HARDWARE 4471', amount: money('-4600'), lineId: 'l1', entryId: null }] },
    { why: 'line_later', total: money('30000'), items: [{ date: '2026-03-31', otherDate: '2026-04-02', description: 'TRANSFER TO SAVINGS', amount: money('30000'), lineId: 'l2', entryId: 'e2' }] },
  ],
  unexplained: money('10000'),
  causes: ['opening', 'missing_lines'],
  opening: { date: '2025-04-01', amount: money('100000') },
  newestLine: '2026-03-31',
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
});

export async function standInReports(page: Page): Promise<void> {
  await page.route('**/api/reports/bank-reconciliation?*', (route) => {
    const asked = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: reconciliation(asked.get('account')!, asked.get('date')!) });
  });
  await page.route('**/api/reports/compare', (route) => route.fulfill({ json: { matching: null, accounts: [{ code: '1000', name: 'Everyday account' }] } }));
  await page.route('**/api/reports/compare/gst-return', (route) => route.fulfill({ json: { periods: [{ start: '2025-04-01', end: '2025-05-31' }] } }));
  await page.route('**/api/reports/account-lines?*', (route) => {
    const asked = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: lines(asked.get('code')!, asked.get('from')!, asked.get('to')!) });
  });
  await page.route('**/api/reports/balance-sheet?*', (route) => route.fulfill({ json: sheet(new URL(route.request().url()).searchParams.get('date')!) }));
  await page.route('**/api/reports/profit-and-loss?*', (route) => {
    const asked = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: profit(asked.get('from') ?? '2025-04-01', asked.get('to') ?? '2026-03-31') });
  });
  await page.route('**/api/fx/position?*', (route) => route.fulfill({ json: position(new URL(route.request().url()).searchParams.get('date')!) }));
  await page.route('**/api/reports/trial-balance?*', (route) => route.fulfill({ json: report(new URL(route.request().url()).searchParams.get('date')!) }));
}
