import type { Page } from '@playwright/test';
import type { TrialBalance, TrialBalanceAccount } from '../../../libs/api/src/routes.ts';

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
});

export async function standInReports(page: Page): Promise<void> {
  await page.route('**/api/reports/trial-balance?*', (route) => route.fulfill({ json: report(new URL(route.request().url()).searchParams.get('date')!) }));
}
