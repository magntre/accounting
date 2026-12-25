import { chartAccounts, standInBooks } from './books.ts';
import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('a chart file is checked, then imported', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2 } }));
  const accounts: typeof chartAccounts = [];
  await standInBooks(page, accounts);
  const sent: (string | null)[] = [];
  await page.route('**/api/accounts/import**', (route) => {
    sent.push(route.request().postData());
    if (!route.request().url().includes('dryRun')) accounts.push(...chartAccounts);
    return route.fulfill({ json: { added: chartAccounts.length, renamed: 0, unchanged: 0 } });
  });
  const file = 'code,name,type\n1000,Everyday account,asset\n';
  await page.goto('/settings/chart');
  await page.getByLabel('Chart file (CSV)').setInputFiles({ name: 'chart.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
  await page.getByRole('button', { name: 'Check file' }).press('Enter');
  await expect(page.getByText('Nothing is imported yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Import 5 accounts' }).press('Enter');
  await expect(page.getByText('Imported. 5 new accounts')).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(chartAccounts.length + 1);
  expect(sent).toEqual([file, file]);
});
