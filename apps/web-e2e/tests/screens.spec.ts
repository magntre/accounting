import { standIn } from './bank.ts';
import { standInBooks } from './books.ts';
import { accessibilityFaults, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, currency: 'NZD', decimals: 2 } }));
  await standIn(page);
  await standInBooks(page);
});

for (const [name, path, heading] of [
  ['bank-lines', '/bank/lines', 'Lines to code'],
  ['settings-chart', '/settings/chart', 'Chart of accounts'],
  ['settings-opening', '/settings/opening', 'Opening balances'],
  ['not-found', '/nowhere', 'Page not found'],
] as const) {
  test(`${name} passes axe, fits the width`, async ({ page }, { project }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await accessibilityFaults(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await page.screenshot({ path: `/results/shots/${name}-${project.name}.png`, animations: 'disabled' });
  });
}
