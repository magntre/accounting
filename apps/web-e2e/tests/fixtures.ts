import { expect, test as base } from '@playwright/test';
import { verdict } from '../src/verdict.ts';

export const test = base.extend<{ expectedProblems: RegExp[]; watched: void }>({
  expectedProblems: [[], { option: true }],
  watched: [
    async ({ context, baseURL, expectedProblems }, use) => {
      const origin = new URL(baseURL ?? '').origin;
      const problems: string[] = [];
      context.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console: ${message.text()}`);
      });
      context.on('weberror', (error) => problems.push(`page: ${error.error().message}`));
      context.on('request', (request) => {
        const url = new URL(request.url());
        if (url.protocol !== 'data:' && url.origin !== origin) problems.push(`left the origin: ${url.origin}`);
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
