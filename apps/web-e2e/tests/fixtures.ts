import { expect, type Page, test as base } from '@playwright/test';
import { verdict } from '../src/verdict.ts';

const testProvider = 'https://provider:8443';

export function dismissedDialog(page: Page): () => string {
  let message = '';
  page.once('dialog', (dialog) => {
    message = dialog.message();
    void dialog.dismiss();
  });
  return () => message;
}

export const test = base.extend<{ expectedProblems: RegExp[]; signsIn: boolean; watched: void }>({
  page: async ({ page }, use) => {
    const getByText = page.getByText.bind(page);
    page.getByText = (text, options) => getByText(text, options).and(page.locator(':not([data-announcer])'));
    await use(page);
  },
  expectedProblems: [[], { option: true }],
  signsIn: [false, { option: true }],
  watched: [
    async ({ context, baseURL, expectedProblems, signsIn }, use) => {
      const appOrigin = new URL(baseURL ?? '').origin;
      const origins = signsIn ? [appOrigin, testProvider] : [appOrigin];
      const sessionUrl = `${appOrigin}/api/session`;
      const problems: string[] = [];
      let signedIn = false;
      context.on('response', (response) => {
        if (response.url() === sessionUrl && response.ok()) signedIn = response.request().method() === 'GET';
      });
      await context.route('**/api/session/authenticator', (route) =>
        route.fulfill({ json: { setUp: false, enrolled: false, enrolWithoutCode: false, unlockedUntil: null, waitUntil: null, refusedCodes: null } }),
      );
      await context.route('**/api/summary/layout', (route) => route.fulfill({ json: { widgets: null } }));
      await context.route('**/api/reports/owed/summary', (route) => route.fulfill({ json: { date: '2026-09-12', receivable: { totals: [] }, payable: { totals: [] } } }));
      context.on('console', (message) => {
        const signedOut = signsIn && !signedIn && message.location().url === sessionUrl && message.text().includes('status of 401');
        if (message.type() === 'error' && !signedOut) problems.push(`console: ${message.text()}`);
      });
      context.on('weberror', (error) => problems.push(`page: ${error.error().message}`));
      context.on('request', (request) => {
        const url = new URL(request.url());
        if (url.protocol !== 'data:' && !origins.includes(url.origin)) problems.push(`left the origin: ${url.origin}`);
      });
      await use();
      const { unexpected, missing } = verdict(problems, expectedProblems);
      expect(unexpected, 'problems seen by the browser').toEqual([]);
      expect(missing, 'expected problems that did not happen').toEqual([]);
    },
    { auto: true },
  ],
});

export { accessibilityFaults } from './accessibility.ts';
export { expect };
