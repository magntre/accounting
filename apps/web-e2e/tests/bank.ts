import type { Page } from '@playwright/test';
import type { BankLine, BankLines } from '../../../libs/api/src/routes.ts';
import type { BankAccount } from '../../web/src/app/bank/bank-api.ts';

const account = (id: string, label: string): BankAccount => ({ id, label, currency: 'NZD', decimals: 2 });

const line = (id: string, date: string, amount: string, description: string, excluded: string | null = null, held = false, coding: BankLine['coding'] = null): BankLine => ({
  id,
  date,
  amount: { amount, currency: 'NZD' },
  description,
  excluded,
  held,
  coding,
});

export const accounts = [account('1000', 'Everyday account'), account('1010', 'Savings account')];

export const newest = [
  line('a', '2026-03-13', '-18430', 'HARBOUR HARDWARE 4471', null, false, { state: 'booked' }),
  line('b', '2026-03-12', '241500', 'Direct credit KOWHAI CAFE INV-0042'),
  line('c', '2026-03-12', '-1250', 'Monthly account fee', null, true),
  line('d', '2026-03-10', '-9900', 'Transfer entered twice', 'entered twice'),
  line('e', '2026-03-09', '-123456789012', 'A very long description that has to wrap on a narrow screen REFERENCE0000000000000000'),
];

export const older = [line('f', '2025-12-30', '-4500', 'Parking')];

export async function standIn(page: Page): Promise<void> {
  await page.route('**/api/bank/**', (route) => {
    const { pathname, search } = new URL(route.request().url());
    const answers: Record<string, BankLines | { accounts: BankAccount[] }> = {
      '/api/bank/accounts': { accounts },
      '/api/bank/accounts/1000/lines': { lines: newest, next: 'older', open: null },
      '/api/bank/accounts/1000/lines?open=true': { lines: newest.filter((line) => !line.held && line.excluded === null && !line.coding), next: null, open: 2 },
      '/api/bank/accounts/1000/lines?before=older': { lines: older, next: null, open: null },
      '/api/bank/accounts/1010/lines': { lines: [], next: null, open: null },
    };
    const json = answers[pathname + search];
    return json ? route.fulfill({ json }) : route.fulfill({ status: 404 });
  });
}
