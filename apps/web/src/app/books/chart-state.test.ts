import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { ChartStore } from './chart-state.ts';

const bank = { code: '1000', name: 'Everyday account', type: 'asset' };
const counts = { added: 1, renamed: 0, unchanged: 0 };

function books(importStatus = 200) {
  const calls: string[] = [];
  const api = new Api(async (path, init) => {
    calls.push(`${init.method} ${path}`);
    if (init.method === 'GET') return Response.json({ accounts: [bank] });
    const status = path.endsWith('dryRun=true') ? 200 : importStatus;
    return Response.json(status === 200 ? counts : { error: { code: 'internal' } }, { status });
  });
  return { store: new ChartStore(api), calls };
}

test('a file is checked first, imported on confirmation, and the list read again', async () => {
  const { store, calls } = books();
  await store.check(new Blob(['code,name,type\n']));
  assert.equal(store.importing().kind, 'checked');
  await store.confirm();
  assert.deepEqual(calls, ['POST /api/accounts/import?dryRun=true', 'POST /api/accounts/import', 'GET /api/accounts']);
  assert.deepEqual(store.importing(), { kind: 'imported', result: counts });
  assert.deepEqual(store.list(), { kind: 'ready', accounts: [bank] });
});

test('nothing is imported without a check, or after another file is chosen', async () => {
  const { store, calls } = books();
  await store.confirm();
  await store.check(new Blob(['x']));
  store.forget();
  await store.confirm();
  assert.deepEqual(calls, ['POST /api/accounts/import?dryRun=true']);
});

test('the answer to a check of an earlier file is dropped', async () => {
  const { store } = books();
  const checking = store.check(new Blob(['x']));
  store.forget();
  await checking;
  assert.equal(store.importing().kind, 'idle');
});

test('a failed import says so and still reads the list, which may have changed', async () => {
  const { store, calls } = books(500);
  await store.check(new Blob(['x']));
  await store.confirm();
  const now = store.importing();
  assert.equal(now.kind === 'failed' && `${now.step} ${now.error.status}`, 'import 500');
  assert.deepEqual(calls.slice(-2), ['GET /api/accounts', 'POST /api/accounts/import?dryRun=true']);
});

test('an import whose answer was lost is said as done once the file changes nothing any more', async () => {
  let taken = false;
  const api = new Api(async (path, init) => {
    if (init.method === 'GET') return Response.json({ accounts: [bank] });
    if (path.endsWith('dryRun=true')) return Response.json(taken ? { added: 0, renamed: 0, unchanged: 1 } : counts);
    taken = true;
    throw new TypeError('lost');
  });
  const store = new ChartStore(api);
  await store.check(new Blob(['x']));
  await store.confirm();
  assert.deepEqual(store.importing(), { kind: 'imported', result: counts });
});

test('a file that can no longer be read is not sent', async () => {
  const { store, calls } = books();
  await store.check({ arrayBuffer: () => Promise.reject(new Error('gone')) } as Blob);
  const now = store.importing();
  assert.equal(now.kind === 'failed' && now.error.code, 'unreadable');
  assert.deepEqual(calls, []);
});

test('the answer to an import that another choice overtook is dropped', async () => {
  const { store } = books();
  await store.check(new Blob(['x']));
  const importing = store.confirm();
  store.forget();
  await importing;
  assert.equal(store.importing().kind, 'idle');
});

test('a file of exactly the limit is sent', async () => {
  const { store, calls } = books();
  await store.check(new Blob([new Uint8Array(256 * 1024)]));
  assert.equal(calls.length, 1);
});

test('a file over the limit is neither read nor sent', async () => {
  const { store, calls } = books();
  await store.check(new Blob([new Uint8Array(256 * 1024 + 1)]));
  const now = store.importing();
  assert.equal(now.kind === 'failed' && now.error.code, 'too_large');
  assert.deepEqual(calls, []);
});

test('an answer that is not a chart or a count is a failure, not a list', async () => {
  const store = new ChartStore(new Api(async () => Response.json({ accounts: [{ code: '1000' }], added: -1 })));
  await store.load();
  const list = store.list();
  assert.equal(list.kind === 'failed' && list.error.code, 'bad_answer');
  await store.check(new Blob(['x']));
  const now = store.importing();
  assert.equal(now.kind === 'failed' && now.error.code, 'bad_answer');
});

test('an import whose answer was lost stays failed while the file would still change something', async () => {
  const api = new Api(async (path, init) => {
    if (init.method === 'GET') return Response.json({ accounts: [bank] });
    if (path.endsWith('dryRun=true')) return Response.json(counts);
    throw new TypeError('lost');
  });
  const store = new ChartStore(api);
  await store.check(new Blob(['x']));
  await store.confirm();
  assert.equal(store.importing().kind, 'failed');
});

test('stopping an account is asked first, and the list is read again once it is done', async () => {
  const calls: string[] = [];
  const api = new Api(async (path, init) => {
    calls.push(`${init.method} ${path}`);
    return Response.json(init.method === 'GET' ? { accounts: [bank] } : { changed: !path.endsWith('dryRun=true'), balances: [] });
  });
  const store = new ChartStore(api);
  await store.askStop('470');
  assert.deepEqual(store.using(), { kind: 'asking', code: '470', balances: [] });
  await store.setInUse('470', false);
  assert.deepEqual(calls, ['POST /api/accounts/use?dryRun=true', 'POST /api/accounts/use', 'GET /api/accounts']);
  assert.equal(store.using().kind, 'idle');
});
