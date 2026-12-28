import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Api } from '../api.ts';
import { payOptions, payProblem, stillMissing } from './pay-accounts-texts.ts';
import { PayAccountsStore } from './pay-accounts-state.ts';

const candidates = [
  { code: '477', name: 'Wages', type: 'expense' },
  { code: '825', name: 'PAYE', type: 'liability' },
];
const books = (code: string | null) => ({ accounts: [{ role: 'wages', code, types: ['expense'] }], candidates });

test('each total offers only accounts of its type, and what is missing is counted', () => {
  assert.deepEqual(payOptions(['expense'], candidates), [candidates[0]]);
  assert.equal(stillMissing([{ role: 'wages', code: '477', types: [] }]), 'Each of them has an account.');
  assert.match(stillMissing([{ role: 'wages', code: null, types: [] }]), /^1 has no account yet\. A pay run that needs it /);
  assert.match(
    stillMissing([{ role: 'wages', code: null, types: [] }, { role: 'tax_payable', code: null, types: [] }]),
    /^2 have no account yet\. A pay run that needs one of them /,
  );
  assert.equal(payProblem(new ApiError(400, 'refused', '', [{ code: 'bank_account' }])), 'A bank account cannot be used for this. Choose another account.');
});

test('a saved account is read back, and a lost answer counts when the books hold it', async () => {
  let held: string | null = null;
  let fail = false;
  const sent: unknown[] = [];
  const api = {
    get: async () => books(held),
    post: async (_path: string, body: { code: string }) => {
      sent.push(body);
      held = body.code;
      if (fail) throw new ApiError(0, 'unanswered', '');
      return { changed: true };
    },
  } as unknown as Api;
  const store = new PayAccountsStore(api);
  await store.load();
  assert.equal(await store.save('wages', '477'), true);
  assert.deepEqual(sent, [{ role: 'wages', code: '477' }]);
  fail = true;
  assert.equal(await store.save('wages', '477'), true);
  assert.equal(store.saving().kind, 'saved');
  api.post = async () => {
    throw new ApiError(0, 'unanswered', '');
  };
  assert.equal(await store.save('wages', '825'), false);
  assert.equal(store.saving().kind, 'failed');
});

test('saving with no account chosen sends nothing and says so until one is picked', async () => {
  const api = { post: async () => assert.fail('nothing is sent') } as unknown as Api;
  const store = new PayAccountsStore(api);
  assert.equal(await store.save('wages', null), false);
  assert.deepEqual(store.saving(), { kind: 'unchosen', role: 'wages' });
  store.chosen();
  assert.deepEqual(store.saving(), { kind: 'idle' });
});
