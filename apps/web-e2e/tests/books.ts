import type { Page } from '@playwright/test';
import type { Account } from '../../../libs/api/src/routes.ts';

export const chartAccounts: Account[] = [
  { code: '1000', name: 'Everyday account', type: 'asset' },
  { code: '2200', name: 'GST', type: 'liability' },
  { code: '3000', name: 'Opening balances', type: 'equity' },
  { code: '4000', name: 'Sales of goods and services to customers in the district', type: 'income' },
  { code: '6100', name: 'Rent', type: 'expense' },
];

export async function standInBooks(page: Page, accounts: Account[] = chartAccounts): Promise<void> {
  await page.route('**/api/accounts', (route) => route.fulfill({ json: { accounts } }));
}
