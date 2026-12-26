import { expect, test as base } from '@playwright/test';
import { verdict } from '../src/verdict.ts';

const testProvider = 'https://provider:8443';

export const test = base.extend<{ expectedProblems: RegExp[]; signsIn: boolean; asks: string; watched: void }>({
  expectedProblems: [[], { option: true }],
  signsIn: [false, { option: true }],
  asks: ['', { option: true }],
  watched: [
    async ({ context, baseURL, expectedProblems, signsIn, asks }, use) => {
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
      context.on('console', (message) => {
        const signedOut = signsIn && !signedIn && message.location().url === sessionUrl && message.text().includes('status of 401');
        const question = asks !== '' && message.location().url === `${appOrigin}${asks}` && message.text().includes('status of 400');
        if (message.type() === 'error' && !signedOut && !question) problems.push(`console: ${message.text()}`);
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
