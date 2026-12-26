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
  await expect(page.getByRole('table').getByRole('link')).toHaveText(['Harbour Cafe', 'Harbour Marine']);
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
});

test.describe('a refused or closed change', () => {
  test.use({ expectedProblems: [/409/] });

  test('is said, and a contact from another system has no Change button', async ({ page }) => {
    const detail = (fromSender: boolean) => ({ ...contact('a', 'Harbour Cafe'), fromSender, country: '', addressLines: [], taxNumber: '', changedAt: '2026-01-02T03:04:05.000Z', sales: [], purchases: [], more: false });
    const changed = { code: 'conflict', message: '', requestId: 'r', details: [{ code: 'contact_changed', message: '' }] };
    await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
    let fromSender = false;
    await page.route('**/api/contacts/a', (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: detail(fromSender) });
      fromSender = true;
      return route.fulfill({ status: 409, json: { error: changed } });
    });
    await page.goto('/sales/contacts/a');
    await page.getByRole('button', { name: 'Change' }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    await page.getByRole('button', { name: 'Load the contact again' }).click();
    await expect(page.getByText('Another system sends this contact')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change' })).toHaveCount(0);
  });
});

test.describe('a taken name', () => {
  test.use({ expectedProblems: [/409/] });

  test('opens the other contact', async ({ page }) => {
    const detail = (id: string, name: string) => ({ ...contact(id, name), country: '', addressLines: [], taxNumber: '', changedAt: '2026-01-02T03:04:05.000Z', sales: [], purchases: [], more: false });
    const taken = { code: 'conflict', message: '', requestId: 'r', details: [{ code: 'contact_exists', message: '', value: 'b' }] };
    await page.route('**/api/session', (route) => route.fulfill({ json: { user: { name: 'Robin Vale' }, businessName: 'Kowhai Joinery', currency: 'NZD', decimals: 2, timeZone: 'Pacific/Auckland' } }));
    await page.route('**/api/contacts/a', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: detail('a', 'Harbour Cafe') }) : route.fulfill({ status: 409, json: { error: taken } })));
    await page.route('**/api/contacts/b', (route) => route.fulfill({ json: detail('b', 'Harbour Marine') }));
    await page.goto('/sales/contacts/a');
    await page.getByRole('button', { name: 'Change' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Harbour Marine');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('link', { name: 'Open it' }).click();
    await expect(page.getByRole('heading', { name: 'Harbour Marine' })).toBeVisible();
    await expect(page).toHaveURL(/\/sales\/contacts\/b$/);
  });
});
