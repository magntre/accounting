import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Api } from '../api.ts';
import { booksNeedSentence, pointsToExchange } from '../missing-role-texts.ts';
import { chart } from './books-api.ts';
import { addExchangeAccounts, exchangeAccounts, exchangeOffers } from './exchange-accounts.ts';
import { addAccountFor } from './role-accounts.ts';
import { firstMissingExchange } from './roles-texts.ts';

function books(accounts: { code: string; name: string; type: string }[], chosen: Record<string, string> = {}, used: string[] = []) {
  const sent: unknown[] = [];
  const api = {
    get: async (path: string) =>
      path.endsWith('/roles')
        ? { roles: ['fx_clearing', 'fx_result'].map((role) => ({ role, code: chosen[role] ?? null })), used }
        : { accounts },
    postCsv: async (_path: string, file: Blob) => {
      sent.push(await file.text());
      return { added: 1, renamed: 0, unchanged: 0 };
    },
    post: async (_path: string, body: unknown) => {
      sent.push(body);
      return { changed: true };
    },
  } as unknown as Api;
  return { api, sent };
}

test('both accounts are added under the starter chart codes, or the next free one', async () => {
  const { api, sent } = books([{ code: '1310', name: 'Something else', type: 'asset' }]);
  assert.deepEqual(await addExchangeAccounts(api), []);
  assert.deepEqual(sent, [
    'code,name,type\n1311,Money moving between currencies,asset\n',
    { role: 'fx_clearing', code: '1311' },
    'code,name,type\n5640,Exchange gains and losses,expense\n',
    { role: 'fx_result', code: '5640' },
  ]);
});

test('a chosen account is left alone, and one that is there is chosen, not added again', async () => {
  const { api, sent } = books([{ code: '700', name: 'Exchange gains and losses', type: 'expense' }], { fx_clearing: '600' });
  await addExchangeAccounts(api);
  assert.deepEqual(sent, [{ role: 'fx_result', code: '700' }]);
});

test('one that already has entries is left to the person, and the other is still added', async () => {
  const clearing = { code: '1310', name: 'Money moving between currencies', type: 'asset' };
  const { api, sent } = books([clearing], {}, ['1310']);
  assert.deepEqual(await addExchangeAccounts(api), [clearing]);
  assert.deepEqual(sent.at(-1), { role: 'fx_result', code: '5640' });
});

test('a refusal naming either exchange account offers the button, another does not', () => {
  assert.equal(pointsToExchange([booksNeedSentence('fx_clearing fx_result')]), true);
  assert.equal(pointsToExchange(booksNeedSentence('fx_result')), true);
  assert.equal(pointsToExchange(booksNeedSentence('payable')), false);
});

test('the chart page offers it once, on the first exchange account not chosen', () => {
  assert.equal(firstMissingExchange([{ role: 'fx_clearing', code: '1' }, { role: 'fx_result', code: null }]), 'fx_result');
  assert.equal(firstMissingExchange([{ role: 'fx_clearing', code: null }, { role: 'fx_result', code: null }]), 'fx_clearing');
});

test('an account that looks meant for it is offered, not chosen, with what already has entries said', async () => {
  const { api, sent } = books(
    [
      { code: '498', name: 'Unrealised Currency Gains', type: 'expense' },
      { code: '499', name: 'Realised currency losses', type: 'income' },
      { code: '500', name: 'Currency gains', type: 'asset' },
      { code: '501', name: 'Exchange of goods', type: 'expense' },
    ],
    {},
    ['499'],
  );
  const offers = await exchangeOffers(api);
  assert.deepEqual(offers.map(({ wanted, accounts }) => [wanted.role, accounts.map(({ code, used }) => [code, used])]), [['fx_result', [['498', false], ['499', true]]]]);
  assert.deepEqual(sent, []);
});

test('the ready-made chart’s own accounts are offered for both, and none for a role already chosen', async () => {
  const own = [
    { code: '1310', name: 'Money moving between currencies', type: 'asset' },
    { code: '5640', name: 'Exchange gains and losses', type: 'expense' },
  ];
  assert.deepEqual((await exchangeOffers(books(own).api)).map(({ accounts }) => accounts[0]!.code), ['1310', '5640']);
  assert.deepEqual((await exchangeOffers(books(own, { fx_clearing: '1310' }).api)).map(({ wanted }) => wanted.role), ['fx_result']);
});

test('an account that is stopped, kept by the books, holding another role or unfit for this one is not offered', async () => {
  const named = (code: string, more: object = {}) => ({ code, name: 'Money moving between currencies', type: 'asset', ...more });
  const { api } = books([named('1', { stopped: true }), named('2', { reserved: true }), named('3'), named('4')], { fx_result: '3' }, ['4']);
  assert.deepEqual(await exchangeOffers(api), []);
});

test('a new one instead takes the next free code', async () => {
  const { api, sent } = books([{ code: '5640', name: 'Exchange gains and losses', type: 'expense' }]);
  assert.equal(await addAccountFor(api, exchangeAccounts[1]!, await chart(api)), '5641');
  assert.equal(sent.length, 1);
});
