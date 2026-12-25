import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tokenSource, type MintRequest } from './token-source.ts';

const request: MintRequest = { target: 'ledger', tenant: 'tenant-a', methods: ['/s/A', '/s/B'] };

const mintTakes = 5_000;

function source() {
  const clock = { time: 1_000 };
  let count = 0;
  const token = tokenSource(
    async () => {
      clock.time += mintTakes;
      return { token: `token-${++count}`, expires_in: '60' };
    },
    () => clock.time,
  );
  return { token, clock, minted: () => count };
}

test('a token is reused until fewer than 30 seconds remain, counted from when it was asked for', async () => {
  const { token, clock } = source();
  assert.equal(await token(request), 'token-1');
  clock.time += 29_999 - mintTakes;
  assert.equal(await token(request), 'token-1');
  clock.time += 1;
  assert.equal(await token(request), 'token-2');
});

test('calls made while a token is being minted share it', async () => {
  const { token, minted } = source();
  await Promise.all([token(request), token(request)]);
  assert.equal(minted(), 1);
});

test('each target, tenant and set of methods has its own token', async () => {
  const { token, minted } = source();
  await token(request);
  await token({ ...request, methods: ['/s/B', '/s/A'] });
  assert.equal(minted(), 1);
  await token({ ...request, target: 'other' });
  await token({ ...request, tenant: 'tenant-b' });
  await token({ ...request, methods: ['/s/A'] });
  assert.equal(minted(), 4);
});

test('a refused mint is not kept', async () => {
  let refused = true;
  const token = tokenSource(async () => {
    if (refused) throw new Error('refused');
    return { token: 'token', expires_in: '60' };
  });
  await assert.rejects(token(request), /refused/);
  refused = false;
  assert.equal(await token(request), 'token');
});
