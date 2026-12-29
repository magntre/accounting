import type { Page } from '@playwright/test';
import type { BankLine, BankLines, CodingChoices, CodingPlan, LineCoding, MenuFigures } from '../../../libs/api/src/routes.ts';
import type { BankAccount } from '../../web/src/app/bank/bank-api.ts';

const account = (id: string, label: string): BankAccount => ({ id, label, currency: 'NZD', decimals: 2 });

const entry = { source: 'file', removedAt: null, excluded: 0, coded: 0 };

export const uploads = {
  uploads: [
    { ...entry, id: 'u2', at: '2026-03-13T01:00:00Z', lines: 3, from: '2026-03-10', to: '2026-03-13' },
    { ...entry, id: 'u1', at: '2026-03-02T01:00:00Z', lines: 42, coded: 40, from: '2026-02-01', to: '2026-02-28' },
  ],
  next: null,
};

export const balances = {
  date: '2026-03-13',
  balances: [
    { id: '1000', books: { amount: '2318540', currency: 'NZD' }, bank: { amount: { amount: '2300110', currency: 'NZD' }, at: '2026-03-12T18:00:00Z' }, pulledAt: null },
    { id: '1010', books: { amount: '500000', currency: 'NZD' }, bank: null, pulledAt: null },
  ],
};

const line = (id: string, date: string, amount: string, description: string, excluded: string | null = null, held = false, coding: BankLine['coding'] = null): BankLine => ({
  id,
  date,
  amount: { amount, currency: 'NZD' },
  description,
  excluded,
  held,
  coding,
  files: 0,
});

export const accounts = [account('1000', 'Everyday account'), account('1010', 'Savings account')];

const listed = accounts.map((each) => ({ ...each, code: each.id, firstDate: '2025-04-01', kind: null }));

export const newest = [
  line('a', '2026-03-13', '-18430', 'HARBOUR HARDWARE 4471', null, false, { state: 'booked', late: true }),
  line('b', '2026-03-12', '241500', 'Direct credit KOWHAI CAFE INV-0042'),
  line('c', '2026-03-12', '-1250', 'Monthly account fee', null, true),
  line('d', '2026-03-10', '-9900', 'Transfer entered twice', 'entered twice'),
  line('e', '2026-03-09', '-123456789012', 'A very long description that has to wrap on a narrow screen REFERENCE0000000000000000'),
];

export const older = [line('f', '2025-12-30', '-4500', 'Parking', null, false, { state: 'booked' })];

const choices: CodingChoices = {
  registered: true,
  taxCodes: [{ code: 'standard_sale', label: 'GST on sales', direction: 'sale', reasons: [], supplyInfo: false }],
  accounts: [{ code: '4000', name: 'Sales', type: 'income', role: null }],
  documents: [{ id: 'd', kind: 'invoice', number: 'INV-0042', party: 'Kowhai Cafe', date: '2026-03-01', outstanding: { amount: '241500', currency: 'NZD' } }],
  last: null,
};

const money = (amount: string) => ({ amount, currency: 'NZD' });

const plan: CodingPlan = {
  plan: 'seen',
  date: '2026-03-12',
  amount: money('241500'),
  rate: null,
  entry: [
    { code: '1000', name: 'Everyday account', side: 'debit', amount: money('241500') },
    { code: '4000', name: 'Sales', side: 'credit', amount: money('210000') },
    { code: '2200', name: 'GST', side: 'credit', amount: money('31500') },
  ],
  tax: [{ row: 1, code: 'standard_sale', net: money('210000'), tax: money('31500'), gross: money('241500') }],
  paid: [],
  contact: null,
  note: null,
  warnings: [],
  hints: [],
};

const coded: LineCoding = { coding: { key: 'bank:a:1', state: 'booked', refusal: null, contact: { id: 'k', name: 'Harbour Hardware' }, note: 'Gate hinges', undo: null, entry: [
  { code: '1000', name: 'Everyday account', side: 'credit', amount: money('18430') },
  { code: '5100', name: 'Repairs', side: 'debit', amount: money('16026') },
  { code: '2200', name: 'GST', side: 'debit', amount: money('2404') },
] } };

const figures: MenuFigures = {
  bankAccounts: [
    { id: '1000', label: 'Everyday account', toCode: 2, held: 1 },
    { id: '1010', label: 'Savings account', toCode: 0, held: 0 },
  ],
  heldInvoices: 2,
  draftBills: 3,
  refusedBookings: 1,
  payRuns: { held: 1, notBooked: 0 },
  gstReturn: { start: '2026-01-01', end: '2026-02-28', due: '2026-03-30', days: -5 },
};

export async function standIn(page: Page): Promise<void> {
  let undone = false;
  await page.route('**/api/menu/figures', (route) => route.fulfill({ json: figures }));
  const attached: { id: string; name: string; type: string; bytes: number; addedAt: string }[] = [];
  await page.route('**/api/bank/**', (route) => {
    const { pathname, search } = new URL(route.request().url());
    const answers: Record<string, BankLines | typeof balances | typeof uploads | { accounts: BankAccount[] } | CodingChoices | CodingPlan | { coding: { key: string; state: 'pending' } }> = {
      '/api/bank/lines/a/choices': choices,
      '/api/bank/lines/b/choices': choices,
      '/api/bank/lines/d/choices': choices,
      '/api/bank/lines/e/choices': choices,
      '/api/bank/lines/b/coding/plan': plan,
      '/api/bank/lines/b/coding': { coding: { key: 'bank:b:1', state: 'pending' } },
      '/api/bank/accounts': { accounts: listed },
      '/api/bank/balances': balances,
      '/api/bank/accounts/1000/uploads': uploads,
      '/api/bank/accounts/1010/uploads': { uploads: [], next: null },
      '/api/bank/accounts/1000/lines': { lines: newest, next: 'older', open: null, held: null, newer: false },
      '/api/bank/accounts/1000/lines?open=true': { lines: newest.filter((line) => line.held || (line.excluded === null && !line.coding)), next: null, open: 2, held: 1, newer: false },
      '/api/bank/accounts/1000/lines?line=b': { lines: newest, next: 'older', open: null, held: null, newer: false },
      '/api/bank/accounts/1000/lines?before=older': { lines: older, next: null, open: null, held: null, newer: false },
      '/api/bank/accounts/1010/lines': { lines: [], next: null, open: null, held: null, newer: false },
      '/api/bank/accounts/1010/lines?open=true': { lines: [], next: null, open: 0, held: 0, newer: false },
    };
    if (pathname.endsWith('/files')) {
      const request = route.request();
      if (request.method() === 'POST') attached.push({ id: 'f', name: decodeURIComponent(request.headers()['file-name']!), type: 'application/pdf', bytes: 2400, addedAt: '2026-03-20T12:00:00Z' });
      return route.fulfill({ json: { id: 'f', added: true, files: attached, storage: { usedBytes: 2400, quotaBytes: 1_000_000, nearlyFull: false } } });
    }
    if (pathname === '/api/bank/lines/a/coding/undo' && !search) undone = true;
    if (pathname === '/api/bank/lines/d/excluded') return route.fulfill({ json: route.request().postDataJSON() });
    if (pathname === '/api/bank/lines/c/held') {
      const candidates = [{ ...newest[2], id: 'g', date: '2026-03-11', description: 'ACCOUNT FEE MARCH', held: false }];
      return route.fulfill({ json: route.request().method() === 'GET' ? { candidates } : {} });
    }
    const json =
      pathname === '/api/bank/lines/a/coding/undo' ? (search ? {} : { undo: { state: 'booked' } }) : pathname === '/api/bank/lines/a/coding' ? (undone ? { coding: null } : coded) : answers[pathname + search];
    return json ? route.fulfill({ json }) : route.fulfill({ status: 404 });
  });
}
