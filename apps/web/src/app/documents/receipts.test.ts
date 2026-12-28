import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { elsewherePath, ReceiptsStore } from './receipts-state.ts';

const draft = { id: 'd1', revision: 1, supplier: null, number: null, date: null, dueDate: null, currency: null, reference: null, note: null, lines: [] };

const file = (name: string, type = 'application/pdf') => new File(['%PDF-'], name, { type });

function answering(...answers: [number, unknown][]) {
  const asked: string[] = [];
  const api = new Api(async (path, init) => {
    asked.push(`${init.method} ${String(path)}`);
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  let ids = 0;
  return { store: new ReceiptsStore(api, () => `d${++ids}`), asked };
}

const states = (store: ReceiptsStore) => store.list().map(({ state, on, problem }) => [state, on?.kind, problem]);

test('each file becomes a draft of its own, one after another', async () => {
  const { store, asked } = answering([200, draft], [200, { id: 'f', added: true }], [200, draft], [200, { id: 'f', added: false, on: { kind: 'draft', id: 'd1' } }]);
  await store.add([file('a.pdf'), file('b.pdf')]);
  assert.deepEqual(states(store), [['added', undefined, ''], ['added', 'draft', '']]);
  assert.deepEqual(asked, ['POST /api/purchases/drafts', 'POST /api/purchases/drafts/d1/files', 'POST /api/purchases/drafts', 'POST /api/purchases/drafts/d2/files']);
});

test('a file of another kind makes no draft', async () => {
  const { store, asked } = answering();
  await store.add([file('a.txt', 'text/plain')]);
  assert.deepEqual(states(store), [['failed', undefined, 'This is not a PDF, JPEG or PNG file.']]);
  assert.deepEqual(asked, []);
});

test('a refused file leaves no empty draft, and the next one is still added', async () => {
  const { store, asked } = answering([200, draft], [400, { error: 'refused', details: [{ code: 'file_quota' }] }], [200, {}], [200, draft], [200, { id: 'f', added: true }]);
  await store.add([file('a.pdf'), file('b.pdf')]);
  assert.equal(store.list()[0]!.state, 'failed');
  assert.equal(store.list()[1]!.state, 'added');
  assert.equal(asked[2], 'POST /api/purchases/drafts/d1/discard');
});

test('a busy server has stored nothing, and a draft that cannot be discarded is mentioned', async () => {
  const { store, asked } = answering([200, draft], [429, {}], [503, {}]);
  await store.add([file('a.pdf')]);
  assert.match(store.list()[0]!.problem, /Try again in a moment\. An empty draft may be left/);
  assert.equal(asked.length, 3);
});

test('a draft that may not have been made is not discarded either', async () => {
  const { store, asked } = answering([503, {}]);
  await store.add([file('a.pdf')]);
  assert.match(store.list()[0]!.problem, /Look in Drafts/);
  assert.equal(asked.length, 1);
});

test('an answer naming a kind nobody knows is not shown', async () => {
  const { store } = answering([200, draft], [200, { id: 'f', added: false, on: { kind: 'other', id: 'x' } }]);
  await store.add([file('a.pdf')]);
  assert.deepEqual(states(store), [['added', undefined, '']]);
});

test('when nobody can tell whether it arrived, the draft is left to be looked at', async () => {
  const { store, asked } = answering([200, draft], [503, { error: 'unavailable' }]);
  await store.add([file('a.pdf')]);
  assert.match(store.list()[0]!.problem, /Look in Drafts/);
  assert.equal(asked.length, 2);
});

test('a draft that was never made is not discarded', async () => {
  const { store, asked } = answering([403, { error: 'forbidden' }]);
  await store.add([file('a.pdf')]);
  assert.equal(store.list()[0]!.state, 'failed');
  assert.equal(asked.length, 1);
});

test('a fault in one file does not stop the next', async () => {
  let calls = 0;
  const answers = [draft, { id: 'f', added: true }];
  const api = new Api(async () => new Response(JSON.stringify(answers.shift()), { headers: { 'content-type': 'application/json' } }));
  const store = new ReceiptsStore(api, () => {
    if (++calls === 1) throw new TypeError('fault');
    return 'd1';
  });
  await store.add([file('a.pdf'), file('b.pdf')]);
  assert.deepEqual(store.list().map(({ state }) => state), ['failed', 'added']);
});

test('a draft approved or removed elsewhere is not said to be removed here', async () => {
  const { store } = answering([200, draft], [200, { id: 'f', added: false, on: { kind: 'bill', id: 'b' } }], [404, { error: 'not_found' }]);
  await store.add([file('a.pdf')]);
  await store.remove(1);
  assert.equal(store.list()[0]!.state, 'gone');
  assert.match(store.list()[0]!.problem, /approved or removed elsewhere/);
});

test('the new draft of a file held already can be removed', async () => {
  const { store, asked } = answering([200, draft], [200, { id: 'f', added: false, on: { kind: 'bill', id: 'b' } }], [503, {}], [200, {}]);
  await store.add([file('a.pdf')]);
  await store.remove(1);
  assert.match(store.list()[0]!.problem, /may not have been removed/);
  await store.remove(1);
  assert.deepEqual(states(store), [['removed', undefined, '']]);
  assert.equal(asked.at(-1), 'POST /api/purchases/drafts/d1/discard');
});

test('what already has the file is opened where there is a page for it', () => {
  const paths = (['draft', 'bill', 'invoice', 'line', 'journal'] as const).map((kind) => elsewherePath({ kind, id: 'x' }));
  assert.deepEqual(paths, [['/purchases/bills/drafts', 'x'], ['/purchases/bills', 'x'], ['/sales/invoices', 'x'], null, null]);
});

test('the added receipts are written up one after another, and a skipped one is kept for later', async () => {
  const { store } = answering([200, draft], [200, { id: 'f', added: true }], [200, draft], [200, { id: 'f', added: true }], [200, draft], [200, { id: 'f', added: true }], [200, {}]);
  const added = store.add([file('a.pdf'), file('b.pdf'), file('c.pdf')]);
  store.writeUp();
  assert.equal(store.turn(), null);
  await added;
  store.writeUp();
  assert.deepEqual(store.turn(), { draft: 'd1', at: 1, of: 3 });
  store.saved(true);
  store.next();
  assert.deepEqual(store.turn(), { draft: 'd3', at: 3, of: 3 });
  store.saved(false);
  assert.equal(store.turn(), null);
  assert.deepEqual([store.written(), store.approvable(), store.unwritten()], [2, 1, ['d2']]);
  store.writeUp();
  assert.deepEqual(store.turn(), { draft: 'd2', at: 1, of: 1 });
  store.stop();
  assert.equal(store.turn(), null);
  await store.remove(store.list()[0]!.key);
  assert.deepEqual([store.written(), store.approvable()], [1, 0]);
});
