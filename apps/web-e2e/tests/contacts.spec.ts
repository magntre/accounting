import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

const contact = (id: string, name: string) => ({ id, name, email: '', fromSender: false });

test('search by name and show more', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route(/\/api\/contacts(\?.*)?$/, (route) => {
    const asked = new URL(route.request().url()).searchParams;
    if (asked.get('after') === 'a') return route.fulfill({ json: { contacts: [contact('b', 'Harbour Marine')], next: null } });
    const first = asked.get('search') === 'harbour' ? contact('a', 'Harbour Cafe') : contact('c', 'Bay Timber');
    return route.fulfill({ json: { contacts: [first], next: asked.has('search') ? 'a' : null } });
  });
  await page.goto('/sales/contacts');
  await expect(page.getByText('Bay Timber')).toBeVisible();
  await page.getByRole('searchbox').fill('  harbour ');
  await page.getByRole('searchbox').press('Enter');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(page.getByRole('cell')).toHaveText(['Harbour Cafe', 'Harbour Marine']);
});
