import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { RolesStore } from './roles-state.ts';
import { eligible, roleLabel, saveProblem } from './roles-texts.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function server(post: () => Response) {
  const asked: string[] = [];
  const api = new Api(async (path, init) => {
    asked.push(`${init?.method} ${path}${init?.body ? ` ${String(init.body)}` : ''}`);
    return init?.method === 'POST' ? post() : json({ roles: [{ role: 'sales', code: null }] });
  });
  return { api, asked };
}

test('a role is named in words and offers only accounts that can take it', () => {
  assert.equal(roleLabel('fx_result'), 'Exchange gains and losses');
  const account = (code: string, type: 'income' | 'asset') => ({ code, name: code, type });
  const accounts = [account('200', 'income'), account('201', 'income'), account('202', 'income'), account('600', 'asset')];
  const chosen = [{ role: 'sales' as const, code: '201' }, { role: 'fx_result' as const, code: '202' }];
  assert.deepEqual(eligible('sales', accounts, chosen).map(({ code }) => code), ['200', '201']);
});

test('a choice is sent once and the list is read again', async () => {
  const { api, asked } = server(() => json({ changed: true }));
  const store = new RolesStore(api);
  const first = store.choose('sales', '200');
  assert.equal(await store.choose('sales', '200'), false);
  await first;
  assert.deepEqual(asked, ['POST /api/accounts/roles {"role":"sales","code":"200"}', 'GET /api/accounts/roles']);
  assert.equal(store.saving().kind, 'saved');
  assert.equal(store.roles().kind, 'ready');
});

test('a refusal is said in plain words, and a lost answer is not called a failure', async () => {
  const { api } = server(() => json({ error: { code: 'refused', details: [{ code: 'role_used' }] } }, 422));
  const store = new RolesStore(api);
  await store.choose('sales', '200');
  const now = store.saving();
  assert.match(now.kind === 'failed' ? saveProblem(now.error) : '', /has entries booked to it/);
  assert.match(saveProblem(new ApiError(0, 'unreachable', '')), /could not tell whether it was saved/);
  const refused = (code: string) => saveProblem(new ApiError(422, 'refused', '', [{ code }]));
  for (const code of ['role_taken', 'bank_account', 'payroll_account', 'role_type', 'account_used', 'role_used', 'no_account']) assert.doesNotMatch(refused(code), /It was not saved/, code);
  assert.equal(new Set(['role_taken', 'bank_account', 'payroll_account', 'role_type', 'account_used', 'role_used', 'no_account'].map(refused)).size, 7);
  assert.equal(refused('constructor'), 'It was not saved.');
  assert.match(saveProblem(new ApiError(403, 'forbidden', '')), /not allowed/);
});

test('a list that is not of the promised shape is not shown', async () => {
  for (const role of [{ role: 'other', code: null }, { role: 'sales', code: 200 }]) {
    const store = new RolesStore(new Api(async () => json({ roles: [role] })));
    await store.load();
    assert.equal(store.roles().kind, 'failed');
  }
});
