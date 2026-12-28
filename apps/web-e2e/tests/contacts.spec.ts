import { expect, test } from './fixtures.ts';

test.use({ baseURL: 'https://accounting:8443' });

const contact = (id: string, name: string) => ({ id, name, email: '', fromSender: false });

test('search by name and show more', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route(/\/api\/contacts(\?.*)?$/, (route) => {
    const asked = new URL(route.request().url()).searchParams;
    if (asked.get('after') === 'a') return route.fulfill({ json: { contacts: [{ ...contact('b', 'Harbour Marine'), fromSender: true }], next: null } });
    const first = asked.get('search') === 'harbour' ? { ...contact('a', 'Harbour Cafe'), email: 'accounts@harbour.example' } : contact('c', 'Bay Timber');
    return route.fulfill({ json: { contacts: [first], next: asked.has('search') ? 'a' : null } });
  });
  await page.goto('/sales/contacts');
  await expect(page.getByText('Bay Timber')).toBeVisible();
  await page.getByRole('searchbox').fill('  harbour ');
  await page.getByRole('searchbox').press('Enter');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(page.getByRole('table').getByRole('link')).toHaveText(['Harbour Cafe', 'Harbour Marine']);
  await expect(page.getByRole('link', { name: 'Harbour Cafe' })).toHaveAttribute('href', '/sales/contacts/a');
  await expect(page.getByRole('cell', { name: 'accounts@harbour.example', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'From another system', exact: true })).toBeVisible();
});

test('a contact is added from the list and then changed', async ({ page }) => {
  const saved = { ...contact('a', 'Harbour Cafe'), country: '', addressLines: [], taxNumber: '', changedAt: '2026-01-02T03:04:05.000Z', sales: [], purchases: [], more: false };
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  await page.route(/\/api\/contacts(\?.*)?$/, (route) => route.fulfill({ json: route.request().method() === 'GET' ? { contacts: [], next: null } : { id: 'a' } }));
  await page.route('**/api/contacts/a', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: saved });
    saved.email = route.request().postDataJSON().email;
    return route.fulfill({ json: { id: 'a' } });
  });
  await page.goto('/purchases/contacts');
  await page.getByRole('button', { name: 'Add a contact' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Harbour Cafe');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/purchases\/contacts\/a$/);
  await page.getByRole('button', { name: 'Change' }).click();
  await page.getByRole('textbox', { name: 'Email' }).fill('pay@harbour.example');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('pay@harbour.example')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change' })).toBeFocused();
});

test('another contact on the same page is read, and one from another system has no Change button', async ({ page }) => {
  const detail = (id: string, name: string, fromSender: boolean) => ({ ...contact(id, name), fromSender, country: '', addressLines: [], taxNumber: '', changedAt: '2026-01-02T03:04:05.000Z', sales: [], purchases: [], more: false });
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
  const money = { amount: '100', currency: 'NZD' };
  const owed = { id: 'i', number: 'INV-0042', party: 'Harbour Cafe', date: '2026-01-05', dueDate: null, currency: 'NZD', decimals: 2, sent: false, total: money, credited: { amount: '0', currency: 'NZD' }, paid: money, owing: money, notBooked: { amount: '0', currency: 'NZD' } };
  await page.route('**/api/contacts/a', (route) => route.fulfill({ json: { ...detail('a', 'Harbour Cafe', false), sales: [owed] } }));
  await page.route('**/api/contacts/b', (route) => route.fulfill({ json: detail('b', 'Harbour Marine', true) }));
  await page.goto('/sales/contacts/a');
  await expect(page.getByRole('link', { name: 'INV-0042' })).toHaveAttribute('href', '/sales/invoices/i');
  await page.getByRole('button', { name: 'Change' }).click();
  await page.evaluate(() => {
    history.pushState(null, '', '/sales/contacts/b');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByRole('heading', { name: 'Harbour Marine' })).toBeVisible();
  await expect(page.getByText('Another system sends this contact')).toBeVisible();
  await expect(page.getByRole('button', { name: /Change|Save/ })).toHaveCount(0);
});
