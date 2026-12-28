import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Api } from '../api.ts';
import { addTransfersAccount, transfersAccountName } from './transfers-account.ts';

function books(accounts: object[], code: string | null = null, used: string[] = []) {
  const sent: unknown[] = [];
  const api = {
    get: async (path: string) =>
      path.endsWith('/roles') ? { roles: [{ role: 'transfers', code }], used } : { accounts },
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

test('the account is added under a free code and given the role', async () => {
  const { api, sent } = books([{ code: '890', name: 'Loan', type: 'liability' }]);
  await addTransfersAccount(api);
  assert.deepEqual(sent, [`code,name,type\n891,${transfersAccountName},asset\n`, { role: 'transfers', code: '891' }]);
});

test('an account already of that name is used, not added again', async () => {
  const { api, sent } = books([{ code: '895', name: transfersAccountName, type: 'asset' }]);
  await addTransfersAccount(api);
  assert.deepEqual(sent, [{ role: 'transfers', code: '895' }]);
});

test('nothing is changed where the role is already chosen', async () => {
  const { api, sent } = books([], '890');
  await addTransfersAccount(api);
  assert.deepEqual(sent, []);
});

test('an account of that name with entries is left for the person to choose', async () => {
  const { api, sent } = books([{ code: '895', name: transfersAccountName, type: 'asset' }], null, ['895']);
  assert.equal((await addTransfersAccount(api))?.code, '895');
  assert.deepEqual(sent, []);
});

test('a stopped, reserved or expense account of that name is not used', async () => {
  const name = transfersAccountName;
  const { api, sent } = books([
    { code: '890', name, type: 'asset', stopped: true },
    { code: '891', name, type: 'asset', reserved: true },
    { code: '892', name, type: 'expense' },
  ]);
  await addTransfersAccount(api);
  assert.deepEqual(sent.at(-1), { role: 'transfers', code: '893' });
});
