import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Api } from '../api.ts';
import { starterChart } from './books-api.ts';

const answering = (body: unknown, sent: unknown[] = []) => ({ post: async (...call: unknown[]) => (sent.push(call), body) }) as unknown as Api;

test('the list is asked for as a dry run, and only the add writes', async () => {
  const sent: unknown[] = [];
  const api = answering({ accounts: [{ code: '1000', name: 'Business bank account', type: 'asset' }] }, sent);
  await starterChart(api, 'sole', true);
  await starterChart(api, 'company', false);
  assert.deepEqual(sent, [
    ['/api/accounts/starter?dryRun=true', { kind: 'sole' }],
    ['/api/accounts/starter', { kind: 'company' }],
  ]);
});

test('an answer that is not a list of accounts is refused', async () => {
  for (const body of [undefined, { accounts: 4 }, { accounts: [{ code: '1000', name: 'Sales' }] }]) {
    await assert.rejects(starterChart(answering(body), 'sole', true), { code: 'bad_answer' });
  }
});
