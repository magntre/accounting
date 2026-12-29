import { accounts } from './bank.ts';
import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

const line = (row: number, amount: string, description: string, verdict: string, chosen: boolean) => ({ row, date: '2026-03-12', amount: { amount, currency: 'NZD' }, description, verdict, chosen });
const lines = [line(2, '241500', 'Direct credit KOWHAI CAFE', 'new', true), line(3, '-1250', 'Monthly account fee', 'possible', false)];

test('a bank file is checked, taken in with a doubtful line added, and removed again', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route('**/api/bank/accounts', (route) => route.fulfill({ json: { accounts } }));
  let stored = 0;
  let removed = false;
  const entry = { id: 'u-1', source: 'file', at: '2026-03-13T01:00:00Z', removedAt: null, lines: 2, excluded: 0, coded: 0, from: '2026-03-12', to: '2026-03-12' };
  await page.route('**/api/bank/accounts/*/uploads', (route) => route.fulfill({ json: { uploads: stored && !removed ? [entry] : [], next: null } }));
  await page.route('**/api/bank/uploads/u-1/remove', (route) => {
    removed = true;
    return route.fulfill({ json: { removed: 2 } });
  });
  await page.route('**/api/bank/accounts/*/uploads?*', (route) => {
    const url = route.request().url();
    const kept = !url.includes('dryRun');
    stored += Number(kept);
    const answered = lines.map((each) => ({ ...each, chosen: url.includes('add=3') || each.chosen }));
    return route.fulfill({ json: { lines: answered, zero: 0, early: 0, upload: kept ? 'u-1' : null } });
  });
  await page.goto('/bank/imports');
  await page.getByRole('button', { name: 'Check file' }).click();
  await expect(page.getByText('Choose a file first.')).toBeVisible();
  await expect(page.getByLabel('Bank file (CSV)')).toBeFocused();
  await page.getByLabel('Bank file (CSV)').setInputFiles({ name: 'statement.csv', mimeType: 'text/csv', buffer: Buffer.from('Date,Amount,Details\n') });
  await expect(page.getByText('Choose a file first.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Check file' }).click();
  await expect(page.getByText('Nothing is taken in yet.')).toBeVisible();
  expect(stored).toBe(0);
  await page.getByRole('checkbox', { name: /Take in anyway: Monthly account fee/ }).check();
  const sent = page.waitForRequest('**/uploads?add=3');
  await page.getByRole('button', { name: 'Take in 2 lines' }).click();
  expect((await sent).headers()['content-type']).toBe('text/csv');
  await expect(page.getByText('Took in 2 lines.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Code the lines' })).toHaveAttribute('href', `/bank/lines?account=${accounts[0]!.id}`);
  const ask = page.getByRole('button', { name: /^Remove: File taken in/ });
  await ask.click();
  await expect(page.getByRole('button', { name: 'Keep' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(ask).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Keep' })).toBeFocused();
  expect(removed).toBe(false);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByText('Removed 2 lines.')).toBeVisible();
  await expect(page.getByText('Nothing has been taken into this account yet.')).toBeVisible();
});
