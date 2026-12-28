import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { GatewaysStore } from './gateways-state.ts';
import { beforeSaving, gatewayProblem, inAccount } from './gateways-texts.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const books = {
  gateways: [{ gateway: 'card', currency: 'NZD', code: '610', paid: true }],
  accounts: [
    { code: '610', name: 'Card', clearing: true, balances: [{ amount: '-1250', currency: 'NZD', decimals: 2 }, { amount: '0', currency: 'USD', decimals: 2 }] },
    { code: '620', name: 'Transfers', clearing: false, balances: [] },
  ],
};

const choice = { gateway: 'card', currency: 'NZD', code: '620' };

test('it asks before paid codes move and before an account is marked for good', () => {
  assert.equal(
    beforeSaving(choice, books),
    'Payments already booked for card in NZD stay in account 610. Later ones go to 620. Account 620 Transfers becomes a gateway account. That cannot be undone.',
  );
  assert.equal(beforeSaving({ ...choice, code: '610' }, books), '');
  assert.equal(beforeSaving({ ...choice, gateway: 'bank', code: '610' }, books), '');
});

test('what is in an account is said with its currency', () => {
  assert.equal(inAccount(books.accounts, '610'), '−12.50 NZD');
  assert.equal(inAccount(books.accounts, '620'), 'Nothing');
});

test('a lost answer is a success once the books show the choice, not otherwise, and a refusal is said in words', async () => {
  const answers = [() => new Response('', { status: 504 }), () => json({ error: { code: 'refused', details: [{ code: 'role_taken' }] } }, 422)];
  const api = new Api(async (_path, init) => (init?.method === 'POST' ? answers.shift()!() : json(books)));
  const store = new GatewaysStore(api);
  assert.equal(await store.save({ ...choice, code: '610' }), true);
  answers.unshift(() => new Response('', { status: 504 }));
  assert.equal(await store.save(choice), false);
  assert.equal(await store.save(choice), false);
  const saved = store.saving();
  assert.equal(saved.kind === 'failed' && gatewayProblem(saved.error), 'That account is already used for something else. Choose another one.');
  assert.match(gatewayProblem(new ApiError(403, 'forbidden', '')), /not allowed/);
});
