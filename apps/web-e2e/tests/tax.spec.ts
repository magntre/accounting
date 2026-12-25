import { expect, test } from './fixtures.ts';
import { standInTax } from './tax.ts';

test.use({ baseURL: 'https://accounting:8443' });

test('a box of the GST return opens from the keyboard to what it is made of', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await standInTax(page);
  await page.goto('/tax/return');
  await expect(page.getByText('To pay: 1,475.96 NZD')).toBeVisible();
  await expect(page.getByText('HARBOUR HARDWARE 4471')).toBeHidden();
  await page.locator('summary').filter({ hasText: 'Purchases and expenses' }).press('Enter');
  await expect(page.getByText('HARBOUR HARDWARE 4471')).toBeVisible();
  await expect(page.getByText('Kowhai Joinery')).toBeHidden();
  await expect(page.getByLabel('Period ending')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByText('Kowhai Joinery')).toBeVisible();
  await expect(page.getByText('HARBOUR HARDWARE 4471')).toBeVisible();
  await expect(page.getByLabel('Period ending')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
});
