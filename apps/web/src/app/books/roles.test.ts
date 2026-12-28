import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { RolesStore } from './roles-state.ts';
import { eligible, forGood, forGoodWords, missingRole, roleLabel, saveProblem } from './roles-texts.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function server(post: () => Response) {
  const asked: string[] = [];
  const api = new Api(async (path, init) => {
    asked.push(`${init?.method} ${path}${init?.body ? ` ${String(init.body)}` : ''}`);
    return init?.method === 'POST' ? post() : json({ roles: [{ role: 'sales', code: null }], used: [] });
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
    const store = new RolesStore(new Api(async () => json({ roles: [role], used: [] })));
    await store.load();
    assert.equal(store.roles().kind, 'failed');
  }
  for (const used of [undefined, '200', [200]]) {
    const store = new RolesStore(new Api(async () => json({ roles: [], used })));
    await store.load();
    assert.equal(store.roles().kind, 'failed', JSON.stringify(used));
  }
});

test('a choice that could not be undone is asked about first', () => {
  assert.equal(forGood('tax', '2200', null, ['2200']), true);
  assert.equal(forGood('tax', '2200', '2100', ['2200']), true);
  for (const [role, code, current, used] of [
    ['tax', '2200', null, []],
    ['tax', '2200', '2200', ['2200']],
    ['tax', '2200', '2100', ['2200', '2100']],
    ['fx_clearing', '2200', null, ['2200']],
  ] as const) assert.equal(forGood(role, code, current, used), false, `${role} ${current} ${used}`);
  const words = forGoodWords('2200', [{ code: '2200', name: 'GST', type: 'liability' }]);
  assert.equal(words, 'This cannot be changed later. 2200 GST already has entries. Choose it?');
});

test('the roles stand open only while one is missing or they cannot be read', () => {
  assert.equal(missingRole({ kind: 'loading' }), false);
  assert.equal(missingRole({ kind: 'failed', error: new ApiError(503, 'unavailable', '') }), true);
  assert.equal(missingRole({ kind: 'ready', used: [], roles: [{ role: 'tax', code: '2200' }] }), false);
  assert.equal(missingRole({ kind: 'ready', used: [], roles: [{ role: 'tax', code: '2200' }, { role: 'sales', code: null }] }), true);
});

test('a choice whose answer was lost is saved once the list reads it back', async () => {
  for (const [code, kind] of [['200', 'saved'], [null, 'failed']] as const) {
    const store = new RolesStore(new Api(async (path, init) => (init.method === 'POST' ? json({ error: { code: 'internal' } }, 500) : json({ roles: [{ role: 'sales', code }], used: [] }))));
    await store.choose('sales', '200');
    assert.equal(store.saving().kind, kind);
  }
});
