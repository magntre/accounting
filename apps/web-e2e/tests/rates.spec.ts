import { accessibilityFaults, expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('an exchange rate is added by keyboard', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({
    json: { user: { name: 'Robin Vale' }, permissions: ['rates.read', 'rates.import'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' },
  }));
  const rates = [{ currency: 'USD', date: '2026-07-01', quote: 'home_per_foreign', rate: '1.62', source: 'Typed from the bank statement' }];
  const sent: string[] = [];
  let refusing = true;
  await page.route('**/api/rates?*', (route) => route.fulfill({ json: { rates: sent.length ? [{ ...rates[0]!, date: '2026-07-03', rate: '1.9' }, ...rates] : rates, next: null } }));
  await page.route('**/api/rates/import*', (route) => {
    if (refusing) return route.fulfill({ json: {} });
    sent.push(route.request().postData()!);
    return route.fulfill({ json: { added: 1, corrected: 0, replaces: [], unchanged: 0 } });
  });

  await page.goto('/settings/rates?currency=USD&date=2026-07-03');
  await expect(page.getByRole('cell', { name: '1 USD = 1.62 NZD' })).toBeVisible();
  await expect(page.getByLabel('Day')).toHaveValue('2026-07-03');
  await page.getByLabel('Rate', { exact: true }).fill('1.9');
  await page.getByLabel('Where it is from').fill('Typed from the bank statement');
  const add = page.getByRole('button', { name: 'Add rate' });
  await add.press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(add).toBeFocused();
  refusing = false;
  await page.keyboard.press('Enter');
  await expect(page.getByText('Added.')).toBeVisible();
  await expect(page.getByRole('cell', { name: '1 USD = 1.9 NZD' })).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);
  expect(sent).toEqual(['date,currency,quote,rate,source\n"2026-07-03","USD","home_per_foreign","1.9","Typed from the bank statement"\n']);
});

test('a file of rates is shown as read, checked, then loaded', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({
    json: { user: { name: 'Robin Vale' }, permissions: ['rates.read', 'rates.import'], currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' },
  }));
  await page.route('**/api/rates?*', (route) => route.fulfill({ json: { rates: [], next: null } }));
  const sent: string[] = [];
  await page.route('**/api/rates/import*', (route) => {
    sent.push(new URL(route.request().url()).search);
    const now = { currency: 'USD', date: '2026-04-14', quote: 'home_per_foreign', rate: '1.62', source: 'the bank' };
    return route.fulfill({ json: { added: 1, corrected: 1, replaces: [{ ...now, was: { quote: 'home_per_foreign', rate: '1.6', source: 'typed' } }], unchanged: 0 } });
  });

  await page.goto('/settings/rates');
  await page.getByText('Load rates from a file').click();
  await page.getByLabel('Rate file (CSV)').setInputFiles({ name: 'rates.csv', mimeType: 'text/csv', buffer: Buffer.from('Date,Currency,Rate\n14/04/2026,USD,1.62\n') });
  await expect(page.getByRole('button', { name: 'Check file' })).toBeDisabled();
  await page.getByRole('radio', { name: '1 USD = 1.62 NZD' }).check();
  await page.getByLabel('Where the rates are from').fill('the bank');
  await page.getByRole('button', { name: 'Check file' }).click();
  await expect(page.getByRole('list', { name: 'Rates that would be replaced' })).toContainText('1 USD = 1.6 NZD now, 1 USD = 1.62 NZD in the file.');
  await page.getByRole('button', { name: 'Load 1 rate, replacing 1' }).click();
  await expect(page.getByText(/^Loaded 1 rate/)).toBeVisible();
  expect(await accessibilityFaults(page)).toEqual([]);
  expect(sent).toEqual(['?dryRun=true', '']);
});
