import type { Page } from '@playwright/test';

export const draft = {
  id: '1f0c0000-0000-4000-8000-000000000001',
  revision: 1,
  supplier: 'Harbour Supplies',
  number: 'HS-77',
  date: '2026-07-01',
  dueDate: null,
  currency: null,
  reference: null,
  note: null,
  lines: [{ description: 'Paper', account: '5000', amount: '11500', taxCode: 'standard_purchase', tax: null }],
};

const money = (amount: string) => ({ amount, currency: 'NZD' });

export const plan = {
  date: '2026-07-01',
  dueDate: null,
  total: money('11500'),
  rate: null,
  contact: { id: null, name: 'Harbour Supplies' },
  entry: [
    { code: '5000', name: 'Purchases', side: 'debit', amount: money('10000') },
    { code: '2200', name: 'GST', side: 'debit', amount: money('1500') },
    { code: '2100', name: 'Bills to pay', side: 'credit', amount: money('11500') },
  ],
  tax: [{ row: 1, code: 'standard_purchase', net: money('10000'), tax: money('1500'), gross: money('11500') }],
  warnings: [],
};

export async function draftBill(page: Page, repeated = false): Promise<void> {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, permissions: ['purchases.drafts.approve', 'purchases.drafts.write'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/accounts', (route) => route.fulfill({ json: { accounts: [{ code: '5000', name: 'Purchases', type: 'expense' }] } }));
  await page.route(`**/api/purchases/drafts/${draft.id}`, (route) => route.fulfill({ json: { ...draft, repeated } }));
  await page.route(`**/api/purchases/drafts/${draft.id}/approve/plan`, (route) => route.fulfill({ json: plan }));
}
