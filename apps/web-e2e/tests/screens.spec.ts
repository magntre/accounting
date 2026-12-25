import { standIn } from './bank.ts';
import { standInBooks } from './books.ts';
import { standInReports } from './reports.ts';
import { standInTax } from './tax.ts';
import { accessibilityFaults, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standIn(page);
  await standInBooks(page);
  await standInReports(page);
  await standInTax(page);
});

for (const [name, path, heading, value] of [
  ['overview', '/overview/summary', 'Summary', 'Set-up is done.'],
  ['bank-lines', '/bank/lines?show=all', 'Lines to code', 'HARBOUR HARDWARE 4471'],
  ['bank-accounts', '/bank/accounts', 'Bank accounts', 'Everyday account'],
  ['settings-chart', '/settings/chart', 'Chart of accounts', 'Everyday account'],
  ['settings-opening', '/settings/opening', 'Opening balances', 'Everyday account'],
  ['reports-trial-balance', '/reports/trial-balance', 'Trial balance', 'Everyday account'],
  ['reports-balance-sheet', '/reports/balance-sheet?date=2026-03-31&compare=true', 'Balance sheet', 'Everyday account'],
  ['reports-profit', '/reports/profit?from=2025-04-01&to=2026-03-31&compare=true', 'Profit and loss', 'Consulting fees'],
  ['reports-account-lines', '/reports/account-lines?account=1000&to=2026-03-31', 'Account lines', 'Opening balances'],
  ['tax-return', '/tax/return', 'GST return', 'To pay: 1,475.96 NZD'],
  ['not-found', '/nowhere', 'Page not found', 'Go to the overview'],
] as const) {
  test(`${name} passes axe, fits the width`, async ({ page }, { project }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expect(page.getByText(value).first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await accessibilityFaults(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await page.screenshot({ path: `/results/shots/${name}-${project.name}.png`, animations: 'disabled' });
  });
}
