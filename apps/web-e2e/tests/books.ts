import type { Page } from '@playwright/test';
import type { Account, OpeningEntry } from '../../../libs/api/src/routes.ts';

export const chartAccounts: Account[] = [
  { code: '1000', name: 'Everyday account', type: 'asset' },
  { code: '2200', name: 'GST', type: 'liability' },
  { code: '4000', name: 'Sales of goods and services to customers in the district', type: 'income' },
  { code: '6100', name: 'Rent', type: 'expense' },
  { code: 'OPENING', name: 'Opening balances', type: 'equity' },
];

const nzd = (amount: string) => ({ amount, currency: 'NZD' });

export const openingEntry: OpeningEntry = {
  date: '2026-03-31',
  state: 'booked',
  entryId: 'entry-1',
  refusal: null,
  reversed: false,
  lines: [
    { code: '1000', side: 'debit', amount: nzd('1250000') },
    { code: '2200', side: 'credit', amount: nzd('184050') },
    { code: 'OPENING', side: 'credit', amount: nzd('1065950') },
  ],
};

export async function standInBooks(page: Page, accounts: Account[] = chartAccounts): Promise<void> {
  await page.route('**/api/opening', (route) => route.fulfill({ json: { opening: openingEntry, sends: true } }));
  await page.route('**/api/accounts', (route) => route.fulfill({ json: { accounts } }));
  await page.route('**/api/gateways', (route) => route.fulfill({ json: { gateways: [], accounts: [] } }));
  await page.route('**/api/invoices/held', (route) => route.fulfill({ json: { invoices: [], next: null, openDay: null, startDay: null, leftOut: { count: 0, invoices: [] } } }));
}
