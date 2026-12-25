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
