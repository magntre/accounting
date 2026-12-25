import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../../database/src/database.ts';
import { exit } from './commands.ts';
import { codeMinutes, userCommands } from './users.ts';

test('a one-time code lasts 30 minutes unless set, and never more than a day', () => {
  assert.equal(codeMinutes({}, 'EXAMPLE'), 30);
  assert.equal(codeMinutes({ EXAMPLE_LINK_CODE_MINUTES: '1440' }, 'EXAMPLE'), 1440);
  for (const text of ['0', '1441', '1.5', '30 ', 'soon']) {
    assert.throws(() => codeMinutes({ EXAMPLE_LINK_CODE_MINUTES: text }, 'EXAMPLE'), /from 1 to 1440/, text);
  }
});

test('an unknown provider, or no short name of who acts, is refused without the database', async () => {
  for (const [command, by, provider, reason] of [
    ['users add', 'Aroha', 'googel', /the provider must be one of google/],
    ['users add', 'a'.repeat(101), 'google', /at most 100 characters/],
    ['users add', 'a'.repeat(100), 'googel', /the provider must be one of google/],
    ['users code', '', 'google', /at most 100 characters/],
    ['users unlink', 'a\nb', 'google', /at most 100 characters/],
    ['users disable', '', 'google', /at most 100 characters/],
  ] as const) {
    const warned: string[] = [];
    const status = await userCommands('EXAMPLE')[command]!.act(
      {} as Database,
      { tenant: '6f1c9e2a-3b4d-4c5e-8f90-123456789abc', by, provider, name: 'Wiremu', user: 'x' },
      { say: () => {}, warn: (line) => void warned.push(line) },
      { EXAMPLE_SIGNIN_PROVIDERS: 'google' },
    );
    assert.equal(status, exit.refusedInput);
    assert.match(warned.join(), reason);
  }
});
