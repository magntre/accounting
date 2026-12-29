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

test('the app serves its page under its policy', async ({ page }) => {
  const answer = await page.goto('/');
  expect(answer?.headers()['content-security-policy']).toContain("default-src 'none'");
  expect(answer?.headers()['content-security-policy']).toContain('frame-src blob:');
  await expect(page).toHaveURL('/overview/summary');
  await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible();
  await expect(page.locator('[role="status"][data-announcer]')).toBeAttached();
  expect(await page.evaluate(() => document.documentElement.clientWidth)).toBe(page.viewportSize()?.width);
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((font) => font.status === 'loaded').map((font) => font.family);
  });
  expect(fonts.join()).toContain('Source Sans 3');
});

test('the menu and its second row work by keyboard', async ({ page }) => {
  await page.goto('/overview/summary');
  const sections = page.getByRole('navigation', { name: 'Sections' });
  const bank = page.getByRole('navigation', { name: 'Bank' });
  await expect(sections).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the page' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('header').getByRole('link')).toBeFocused();
  await expect(page.locator('header').getByRole('link')).toHaveAttribute('href', '/account');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(sections.getByRole('link', { name: 'Overview' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/bank/lines');
  await expect(page.getByRole('heading', { name: 'Lines to code' })).toBeFocused();
  for (const name of ['Waiting for you', 'Bank files', 'Bank accounts']) {
    await page.keyboard.press('Shift+Tab');
    await expect(bank.getByRole('link', { name })).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/bank/accounts');
  await expect(page.getByRole('heading', { name: 'Bank accounts' })).toBeFocused();
  await expect(bank.getByRole('link', { name: 'Bank accounts' })).toHaveAttribute('aria-current', 'page');
  await expect(sections.getByRole('link', { name: 'Bank' })).toHaveAttribute('aria-current', 'true');
});

test('the pages of a section are one row with the current one in view', async ({ page }) => {
  await page.route('**/api/assistants/connections', (route) => route.fulfill({ json: { address: 'https://books.example/api/mcp', connections: [] } }));
  await page.goto('/settings/assistants');
  const pages = page.getByRole('navigation', { name: 'Settings' }).getByRole('link');
  await expect(pages.last()).toBeInViewport({ ratio: 1 });
  expect(await pages.evaluateAll((links) => new Set(links.map((link) => link.getBoundingClientRect().top)).size)).toBe(1);
  await pages.first().focus();
  await expect(pages.first()).toBeInViewport({ ratio: 1 });
});

test('the summary is arranged by keyboard and saved', async ({ page }) => {
  const saved: unknown[] = [];
  await page.route('**/api/summary/layout', (route) => {
    if (route.request().method() === 'POST') saved.push(route.request().postDataJSON());
    if (route.request().method() === 'POST' && saved.length === 1) return route.fulfill({ json: {} });
    const widgets = (saved.at(-1) as { widgets: unknown[] } | undefined)?.widgets;
    return route.fulfill({ json: { widgets: widgets?.length ? widgets : null } });
  });
  await page.goto('/overview/summary');
  await page.getByRole('button', { name: 'Arrange this page' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Arrange this page' })).toBeFocused();
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.getByRole('checkbox', { name: 'Show Profit' }).press('Space');
  await page.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect(page.getByRole('region', { name: 'Profit and loss' })).toBeVisible();
  await page.getByRole('button', { name: 'Arrange this page' }).press('Enter');
  const parts = page.getByRole('list', { name: 'Arrange this page' }).getByRole('listitem');
  const up = page.getByRole('button', { name: 'Move In the bank up' });
  await page.getByRole('button', { name: 'Move In the bank down' }).evaluate((down) => {
    (down as HTMLElement).click();
    document.querySelector<HTMLElement>('[aria-label="Show What waits"]')!.focus();
  });
  await expect(parts).toHaveText([/^What waits/, /^Owed to you/, /^In the bank/, /^Owed by you/, /^Profit/]);
  await expect(page.getByRole('checkbox', { name: 'Show What waits' })).toBeFocused();
  await up.press('Enter');
  await expect(parts).toHaveText([/^What waits/, /^In the bank/, /^Owed to you/, /^Owed by you/, /^Profit/]);
  await expect(up).toBeFocused();
  await up.press('Enter');
  await expect(parts).toHaveText([/^In the bank/, /^What waits/, /^Owed to you/, /^Owed by you/, /^Profit/]);
  await expect(up).toBeFocused();
  await page.getByRole('checkbox', { name: 'Show Profit' }).press('Space');
  await expect(page.getByRole('region', { name: 'Profit and loss' })).toBeHidden();
  await page.getByRole('combobox', { name: 'Column of What waits' }).selectOption('Right');
  await page.getByRole('button', { name: 'Save' }).press('Enter');
  await expect(page.getByText('We could not save how the page is arranged.')).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Arrange this page' })).toBeFocused();
  await expect(page.getByRole('region', { name: 'Profit and loss' })).toBeHidden();
  const arranged = {
    widgets: [
      { id: 'in-the-bank', column: 2, hidden: false },
      { id: 'what-waits', column: 2, hidden: false },
      { id: 'owed-to-you', column: 2, hidden: false },
      { id: 'owed-by-you', column: 2, hidden: false },
      { id: 'profit', column: 1, hidden: true },
    ],
  };
  await page.getByRole('button', { name: 'Arrange this page' }).press('Enter');
  await page.getByRole('button', { name: 'Use the usual page' }).press('Enter');
  await expect(page.getByRole('region', { name: 'Profit and loss' })).toBeVisible();
  expect(saved).toEqual([arranged, arranged, { widgets: [] }]);
});
