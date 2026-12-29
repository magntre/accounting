import { accessibilityFaults, expect, test } from './fixtures.ts';

test('a clean page has no problems', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading')).toHaveText('Fixture page');
  expect(await accessibilityFaults(page)).toEqual([]);
});

test('an accessibility fault is found', async ({ page }) => {
  await page.goto('/no-image-text');
  expect(await accessibilityFaults(page)).toEqual(['image-alt: img']);
});

test('a fault that comes after the first look at a page is found', async ({ page }) => {
  await page.goto('/');
  expect(await accessibilityFaults(page)).toEqual([]);
  await page.evaluate(() => document.body.append(document.createElement('img')));
  expect(await accessibilityFaults(page)).toEqual(['image-alt: img']);
});

test('a fault of WCAG 2.2 is found', async ({ page }) => {
  await page.goto('/small-targets');
  expect((await accessibilityFaults(page)).map((fault) => fault.split(':')[0])).toContain('target-size');
});

test.fail('a problem nobody expects fails the test', async ({ page }) => {
  await page.goto('/console-error');
});

test.describe('a console error', () => {
  test.use({ expectedProblems: [/^console: planted console error$/] });

  test('is noticed', async ({ page }) => {
    await page.goto('/console-error');
  });
});

test.describe('an uncaught error', () => {
  test.use({ expectedProblems: [/^page: planted page error$/] });

  test('is noticed', async ({ page }) => {
    await page.goto('/page-error');
  });
});

test.describe('an inline script', () => {
  test.use({ expectedProblems: [/^console: .*Content Security Policy/] });

  test('is blocked and noticed', async ({ page }) => {
    await page.goto('/inline-script');
    await expect(page).toHaveTitle('Fixture page');
  });
});

test.describe('a request to another origin', () => {
  test.use({ expectedProblems: [/^console: .*Content Security Policy/] });

  test('is blocked by the policy and noticed', async ({ page }) => {
    await page.goto('/outside');
  });
});

test.describe('leaving the origin', () => {
  test.use({ expectedProblems: [/^left the origin: https:\/\/elsewhere\.invalid$/] });

  test('is noticed', async ({ page }) => {
    const left = page.waitForEvent('requestfailed');
    await page.goto('/leave', { waitUntil: 'commit' });
    await left;
  });
});

test.describe('a signed-out answer where nobody signs in', () => {
  test.use({ expectedProblems: [/^console: .*status of 401/] });

  test('is noticed', async ({ page }) => {
    const answered = page.waitForEvent('requestfinished', (request) => request.url().endsWith('/api/session'));
    await page.goto('/signed-out');
    await answered;
  });
});

test.describe('a signed-out answer where a spec signs in', () => {
  test.use({ signsIn: true });

  test('is let through', async ({ page }) => {
    const answered = page.waitForEvent('requestfinished', (request) => request.url().endsWith('/api/session'));
    await page.goto('/signed-out');
    await answered;
  });
});

test.describe('a signed-out answer after a session', () => {
  test.use({ signsIn: true, expectedProblems: [/^console: .*status of 401/] });

  test('is noticed', async ({ page }) => {
    await page.route('**/api/session', (route) => route.fulfill({ json: {} }));
    const first = page.waitForEvent('requestfinished', (request) => request.url().endsWith('/api/session'));
    await page.goto('/signed-out');
    await first;
    await page.unroute('**/api/session');
    const second = page.waitForEvent('requestfinished', (request) => request.url().endsWith('/api/session'));
    await page.reload();
    await second;
  });
});

test('text looked for in the page leaves out what is said to a screen reader', async ({ page }) => {
  await page.setContent('<main><p>Saved.</p></main><div role="status" data-announcer>Saved.</div>');
  await expect(page.getByText('Saved.')).toHaveCount(1);
  await expect(page.getByRole('status')).toHaveText('Saved.');
});
