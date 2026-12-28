import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { UnpaidListStore } from './unpaid-list-state.ts';
import { removalProblem } from './unpaid-texts.ts';

const item = { id: 'a', kind: 'invoice', number: '7', party: 'Someone', date: '2026-03-12', gross: { amount: '11500', currency: 'NZD' }, kept: null };

function books(removal: () => Response) {
  const calls: string[] = [];
  const api = new Api(async (path, init) => {
    calls.push(`${init.method} ${path}`);
    return init.method === 'DELETE' ? removal() : Response.json({ items: calls.includes('DELETE /api/opening/items/a') ? [] : [item] });
  });
  return { store: new UnpaidListStore(api), calls };
}

test('the list is read again after an item is removed', async () => {
  const { store, calls } = books(() => new Response(null, { status: 204 }));
  await store.load();
  assert.equal(store.state().kind, 'ready');
  assert.deepEqual(await store.remove('a'), { values: undefined });
  assert.deepEqual(calls, ['GET /api/opening/items', 'DELETE /api/opening/items/a', 'GET /api/opening/items']);
  assert.equal(store.stopped(), undefined);
  const state = store.state();
  assert.deepEqual(state.kind === 'ready' && state.list.items, []);
});

test('what the server says it removed is handed back', async () => {
  const money = { amount: '11500', currency: 'NZD' };
  const line = { account: '200', code: 'standard_sale', supplyInfo: null, gross: money, tax: { ...money, amount: '1500' }, worth: null };
  const removed = { kind: 'invoice', number: '7', party: 'Example Customer', date: '2026-03-12', dueDate: null, lines: [line] };
  assert.deepEqual(await books(() => Response.json(removed)).store.remove('a'), { values: removed });
  assert.deepEqual(await books(() => Response.json({ ...removed, lines: [] })).store.remove('a'), { values: undefined });
});

test('a second removal while one is on its way is not sent', async () => {
  const { store, calls } = books(() => new Response(null, { status: 204 }));
  const both = await Promise.all([store.remove('a'), store.remove('a')]);
  assert.deepEqual(both, [{ values: undefined }, undefined]);
  assert.equal(calls.filter((call) => call.startsWith('DELETE')).length, 1);
});

test('a removal the server refuses says why, and the list is read again', async () => {
  const { store, calls } = books(() => Response.json({ error: { code: 'refused', details: [{ code: 'item_paid' }] } }, { status: 400 }));
  assert.equal(await store.remove('a'), undefined);
  assert.equal(removalProblem(store.stopped()!), 'A payment is recorded on it, so it stays. Undo that first.');
  assert.equal(calls.at(-1), 'GET /api/opening/items');
  store.forget();
  assert.equal(store.stopped(), undefined);
});

test('a list that is not one is refused', async () => {
  const api = new Api(async () => Response.json({ items: [{ ...item, kept: 'gone' }] }));
  const store = new UnpaidListStore(api);
  await store.load();
  assert.equal(store.state().kind, 'failed');
});
