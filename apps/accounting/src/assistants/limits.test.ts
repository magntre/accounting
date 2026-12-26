import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callLimits, type Held } from './limits.ts';

function limited(perAddress: number) {
  let time = 0;
  let looked = 0;
  const live = new Map<string, Held>();
  const limits = callLimits(() => time, perAddress);
  const call = async (token?: string, address = 'vendor') => {
    const admitted = await limits.admit(token, address, async (value) => {
      looked += 1;
      return live.get(value);
    });
    return 'wait' in admitted ? admitted.wait : admitted.held ? 0 : 'unknown';
  };
  const allow = (token: string, connection = token, tenant = 't', client = 'a') =>
    live.set(token, { account: `${tenant}.user-${token}`, client, connection });
  return { call, allow, live, at: (milliseconds: number) => (time = milliseconds), looked: () => looked };
}

test('strangers spend the limit of their address and of all addresses, which an accepted token does not', async () => {
  const { call, allow, live } = limited(2);
  allow('good');
  assert.equal(await call('good'), 0);
  assert.equal(await call('junk'), 'unknown');
  assert.equal(await call(), 60);
  allow('late');
  assert.equal(await call('late'), 60);
  for (let made = 0; made < 18; made += 1) assert.equal(await call('junk', `address-${made}`), 'unknown');
  assert.equal(await call('junk', 'another'), 60);
  for (let made = 0; made < 10; made += 1) assert.equal(await call('good'), 0);
  live.delete('good');
  assert.equal(await call('good'), 'unknown');
  assert.equal(await call('good'), 60);
});

test('a connection has its own limit, spent without another lookup', async () => {
  const { call, allow, at, looked } = limited(1000);
  allow('one');
  for (let made = 0; made < 60; made += 1) assert.equal(await call('one'), 0);
  assert.equal(await call('one'), 60);
  assert.equal(looked(), 60);
  at(60_000);
  assert.equal(await call('one'), 0);
});

test('an assistant has one limit for all its connections in a tenant', async () => {
  const { call, allow, at } = limited(1000);
  for (let index = 0; index < 11; index += 1) allow(`c${index}`);
  allow('elsewhere', 'elsewhere', 'u');
  allow('other', 'other', 't', 'b');
  for (let made = 0; made < 600; made += 1) assert.equal(await call(`c${made % 10}`), 0);
  assert.equal(await call('c10'), 60);
  assert.deepEqual([await call('elsewhere'), await call('other')], [0, 0]);
  at(60_000);
  assert.equal(await call('c10'), 0);
});
