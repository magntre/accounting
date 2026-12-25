import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../../../../libs/database/src/database.ts';
import { exit } from '../command.ts';
import { codeMinutes, userCommands } from './commands.ts';

test('a one-time code lasts 30 minutes unless set, and never more than a day', () => {
  assert.equal(codeMinutes({}), 30);
  assert.equal(codeMinutes({ PAYROLL_NZ_LINK_CODE_MINUTES: '1440' }), 1440);
  for (const text of ['0', '1441', '1.5', '30 ', 'soon']) {
    assert.throws(() => codeMinutes({ PAYROLL_NZ_LINK_CODE_MINUTES: text }), /from 1 to 1440/, text);
  }
});

test('an unknown role or provider, or too long a name of who acts, is refused without the database', async () => {
  for (const [by, provider, role, reason] of [
    ['Aroha', 'google', 'admin', /the role is one of owner, clerk/],
    ['Aroha', 'googel', 'clerk', /the provider must be one of google/],
    ['a'.repeat(101), 'google', 'clerk', /at most 100 characters/],
  ] as const) {
    const warned: string[] = [];
    const status = await userCommands['users add']!.act(
      {} as Database,
      { tenant: '6f1c9e2a-3b4d-4c5e-8f90-123456789abc', by, provider, name: 'Wiremu', role },
      { say: () => {}, warn: (line) => void warned.push(line), read: async () => '' },
      { PAYROLL_NZ_SIGNIN_PROVIDERS: 'google' },
    );
    assert.equal(status, exit.refusedInput);
    assert.match(warned.join(), reason);
  }
});
