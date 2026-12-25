import assert from 'node:assert/strict';
import test from 'node:test';
import { admit } from './guard.ts';
import { RateLimit } from './limits.ts';

const session = { tenant: 't', user: 'u', name: 'n', role: 'clerk', token: Buffer.alloc(0) };
const signIn = {
  sessionKey: (cookie: string | undefined) => cookie,
  session: async (cookie: string | undefined) => (cookie === 'good' ? session : undefined),
};
const clerk = (role: string) => role === 'clerk';

test('a request is admitted only with a permission, a session and a role that allows it', async () => {
  const limit = new RateLimit(10, () => 0);
  assert.deepEqual(await admit(signIn, limit, 'good', clerk), { session });
  for (const [cookie, allows] of [
    ['good', undefined],
    [undefined, clerk],
    ['ended', clerk],
    ['ended', () => false],
  ] as const) {
    assert.deepEqual(await admit(signIn, limit, cookie, allows), { refused: 'unauthorized' });
  }
});

test('a signed-in person whose role does not allow the request is forbidden it', async () => {
  assert.deepEqual(await admit(signIn, new RateLimit(10, () => 0), 'good', () => false), { refused: 'forbidden' });
});

test('a session over its limit is told how long to wait', async () => {
  const limit = new RateLimit(1, () => 0);
  await admit(signIn, limit, 'good', clerk);
  assert.deepEqual(await admit(signIn, limit, 'good', clerk), { refused: 'too_many_requests', wait: 60 });
});
