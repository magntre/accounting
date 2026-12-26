import assert from 'node:assert/strict';
import test from 'node:test';
import type { Database } from './database/database.ts';
import { exit } from './command.ts';
import { codeMinutes, userCommands } from './user-commands.ts';
import { addUser } from './users/users.ts';

test('a code lasts 30 minutes unless set, from 1 to 1440', () => {
  const set = (value?: string) => codeMinutes({ ACCOUNTING_LINK_CODE_MINUTES: value });
  assert.equal(set(), 30);
  assert.equal(set('1'), 1);
  assert.equal(set('1440'), 1440);
  for (const value of ['0', '1441', '-1', '1.5', 'ten']) assert.throws(() => set(value), /from 1 to 1440/, value);
});

test('a bad name or provider is refused without touching the database', async () => {
  const operator = { database: {} as Database, tenant: '', by: 'operator', now: new Date(0) };
  for (const [name, provider, code] of [
    ['', 'google', 'bad_name'],
    ['Sam\nSam', 'google', 'bad_name'],
    ['a'.repeat(101), 'google', 'bad_name'],
    ['Sam', 'Google', 'bad_provider'],
    ['Sam', '', 'bad_provider'],
  ]) {
    const result = await addUser(operator, { name, provider, minutes: 30 });
    assert.equal('refused' in result && result.refused[0].code, code, JSON.stringify([name, provider]));
  }
});

test('a user is added only for a configured provider', async () => {
  const warned: string[] = [];
  const output = { say: () => {}, warn: (line: string) => void warned.push(line) };
  const status = await userCommands['users add'].act(
    { database: {} as Database },
    { tenant: '6f1c9e2a-3b4d-4c5e-8f90-123456789abc', provider: 'other', name: 'Sam' },
    output,
    {} as never,
    { ACCOUNTING_SIGNIN_PROVIDERS: 'google' },
  );
  assert.equal(status, exit.refusedInput);
  assert.match(warned.join(), /google/);
});

test('resealing is refused without the key file', async () => {
  const output = { say: () => {}, warn: () => {} };
  const run = userCommands['users reseal'].act({ database: {} as Database }, { tenant: '' }, output, {} as never, {});
  await assert.rejects(run, /ACCOUNTING_AUTHENTICATOR_KEY_FILE is needed/);
});
