import type { Page } from '@playwright/test';
import type { Account, BankLine, CodingChoices, CodingPlan, ProfitAndLoss, StatementSection, TaxReturnItem, TaxReturnPreview } from '../../../libs/api/src/routes.ts';

const money = (amount: string) => ({ amount, currency: 'NZD' });

const chart: Account[] = [
  { code: '100', name: 'Everyday account', type: 'asset' },
  { code: '110', name: 'Savings account', type: 'asset' },
  { code: '200', name: 'Money owed by customers', type: 'asset' },
  { code: '300', name: 'Sales', type: 'income' },
  { code: '400', name: 'Materials', type: 'expense' },
  { code: '500', name: 'Rent', type: 'expense' },
  { code: '510', name: 'Power', type: 'expense' },
  { code: '800', name: 'Money owed to suppliers', type: 'liability' },
  { code: '820', name: 'GST', type: 'liability' },
];

const line = (id: string, date: string, amount: string, description: string, coding: BankLine['coding'] = null): BankLine => ({
  id,
  date,
  amount: money(amount),
  description,
  excluded: null,
  held: false,
  coding,
  files: 0,
});

const bankLines = [
  line('a', '2026-03-13', '-18400', 'HARBOUR HARDWARE'),
  line('b', '2026-03-12', '241500', 'Direct credit KOWHAI CAFE'),
  line('c', '2026-03-10', '-172500', 'RIMU PROPERTIES rent'),
  line('d', '2026-03-09', '-13800', 'TUI POWER'),
];

const choices: CodingChoices = {
  registered: true,
  taxCodes: [
    { code: 'standard_sale', label: 'Sale with GST', direction: 'sale', reasons: [], supplyInfo: false },
    { code: 'standard_purchase', label: 'Purchase with GST', direction: 'purchase', reasons: [], supplyInfo: true },
  ],
  accounts: chart.map((account) => ({ ...account, role: null })),
  documents: [],
  last: null,
};

const plan: CodingPlan = {
  plan: 'seen',
  date: '2026-03-12',
  amount: money('241500'),
  rate: null,
  entry: [
    { code: '100', name: 'Everyday account', side: 'debit', amount: money('241500') },
    { code: '300', name: 'Sales', side: 'credit', amount: money('210000') },
    { code: '820', name: 'GST', side: 'credit', amount: money('31500') },
  ],
  tax: [{ row: 1, code: 'standard_sale', net: money('210000'), tax: money('31500'), gross: money('241500') }],
  paid: [],
  contact: null,
  note: null,
  warnings: [],
  hints: [],
};

const item = (id: string, date: string, code: string, net: string, tax: string, gross: string, description: string): TaxReturnItem => ({
  id,
  date,
  code,
  net: money(net),
  tax: money(tax),
  gross: money(gross),
  bankLineId: null,
  description,
  document: null,
});

const boxes = { 5: '1150000', 6: '0', 7: '1150000', 8: '150000', 9: '0', 10: '150000', 11: '230000', 12: '30000', 13: '0', 14: '30000', 15: '120000' };

const taxReturn: TaxReturnPreview = {
  id: '00000000-0000-4000-8000-000000000001',
  period: { start: '2026-01-01', end: '2026-02-28', due: '2026-03-28' },
  currency: 'NZD',
  boxes: Object.fromEntries(Object.entries(boxes).map(([box, amount]) => [box, money(amount)])),
  toPay: money('120000'),
  rounding: money('0'),
  lines: [
    item('a', '2026-01-20', 'standard_sale', '1000000', '150000', '1150000', 'Direct credit KOWHAI CAFE'),
    item('b', '2026-02-13', 'standard_purchase', '200000', '30000', '230000', 'HARBOUR HARDWARE'),
  ],
  late: [],
  lateReasons: [],
  unfiled: { count: 0, items: [] },
  unclaimed: [],
  uncodedLines: 0,
  warnings: [],
  unsettled: { count: 0, postings: [] },
  holding: [],
};

const figure = (amount: bigint, earlier: bigint) => ({ amount: money(String(amount)), earlier: money(String(earlier)), change: money(String(amount - earlier)) });

const section = (key: string, name: string, accounts: [string, string, bigint, bigint][]): StatementSection => {
  const total = figure(
    accounts.reduce((sum, [, , amount]) => sum + amount, 0n),
    accounts.reduce((sum, [, , , earlier]) => sum + earlier, 0n),
  );
  return { key, ...total, lines: [{ key, name, box: null, ...total, accounts: accounts.map(([code, account, amount, earlier]) => ({ code, name: account, ...figure(amount, earlier) })) }] };
};

const profit: ProfitAndLoss = {
  from: '2025-04-01',
  to: '2026-03-31',
  comparedWith: { from: '2024-04-01', to: '2025-03-31' },
  months: [],
  currency: 'NZD',
  decimals: 2,
  sections: [
    section('sales', 'Sales of goods', [['300', 'Sales', 8460000n, 7120000n]]),
    section('expenses', 'Running costs', [['400', 'Materials', 2315000n, 1980000n], ['500', 'Rent', 1800000n, 1740000n], ['510', 'Power', 165000n, 158000n]]),
  ],
  grossProfit: figure(8460000n, 7120000n),
  netProfit: figure(4180000n, 3242000n),
  netProfitAfterTax: figure(4180000n, 3242000n),
  unconverted: [],
  oneMoment: true,
  final: false,
  changedWhileReading: false,
  unsettled: { count: 0, postings: [] },
  closedThrough: null,
  uncoded: 0,
};

export async function inventedBusiness(page: Page): Promise<void> {
  const answers: Record<string, object> = {
    '/api/session': { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', country: 'NZ', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' },
    '/api/accounts': { accounts: chart },
    '/api/opening': { opening: null, sends: true },
    '/api/invoices/held': { invoices: [], next: null, openDay: null, startDay: null, leftOut: { count: 0, invoices: [] } },
    '/api/bank/accounts': { accounts: [{ id: '100', code: '100', label: 'Everyday account', currency: 'NZD', decimals: 2, firstDate: '2025-04-01', kind: null }] },
    '/api/bank/balances': { date: '2026-03-13', balances: [] },
    '/api/summary/layout': { widgets: null },
    '/api/tax/registration': { history: [], declined: false, unpaidAccount: null, takeBack: false },
    '/api/reports/owed/summary': {
      date: '2026-03-13',
      receivable: { totals: [{ currency: 'NZD', decimals: 2, owing: { amount: '1478500', currency: 'NZD' }, count: 4, overdue: { amount: '322000', currency: 'NZD' }, overdueCount: 2 }] },
      payable: { totals: [{ currency: 'NZD', decimals: 2, owing: { amount: '126500', currency: 'NZD' }, count: 1, overdue: { amount: '0', currency: 'NZD' }, overdueCount: 0 }] },
    },
    '/api/bank/accounts/100/uploads': { uploads: [], next: null },
    '/api/bank/accounts/100/lines': { lines: bankLines, next: null, open: bankLines.length, held: 0, newer: false },
    '/api/bank/lines/b/choices': choices,
    '/api/bank/lines/b/coding/plan': plan,
    '/api/reports/profit-and-loss': profit,
    '/api/tax/returns': { returns: [], next: taxReturn.period },
    '/api/tax/filed-elsewhere': { periods: [], next: null, recorded: [] },
    '/api/tax/returns/preview': taxReturn,
  };
  await page.route('**/api/**', (route) => {
    const json = answers[new URL(route.request().url()).pathname];
    return json ? route.fulfill({ json }) : route.fallback();
  });
}
