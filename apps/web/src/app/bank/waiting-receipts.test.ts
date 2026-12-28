import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Api } from '../api.ts';
import { nearFirst, WaitingReceiptsStore } from './waiting-receipts-state.ts';

const receipt = { draft: 'd1', file: 'f1', name: 'taxi.jpg', type: 'image/jpeg', addedAt: '2026-07-03T00:00:00.000Z' };

test('a waiting receipt is put on the line, and one that stopped waiting says so and reads the list again', async () => {
  const sent: unknown[] = [];
  let refuse = true;
  const api = {
    get: async () => ({ receipts: refuse ? [receipt] : [receipt, { ...receipt, draft: 'd2' }], more: false }),
    post: async (path: string, body: unknown) => {
      sent.push([path, body]);
      if (refuse) throw new ApiError(409, 'conflict', '');
    },
  } as unknown as Api;
  const store = new WaitingReceiptsStore(api, () => 'line 1');
  await store.toggle();
  assert.equal(await store.use(receipt), false);
  const now = store.state();
  assert.ok(now.kind === 'ready');
  assert.match(now.problem, /not waiting any more/);
  refuse = false;
  const before = sent.length;
  assert.deepEqual(await Promise.all([store.use(receipt), store.use(receipt)]), [true, false]);
  assert.equal(sent.length, before + 1);
  assert.equal(store.state().kind, 'closed');
  assert.deepEqual(sent.at(-1), ['/api/bank/lines/line%201/receipts', { draft: 'd1' }]);
});

test('when no answer comes the line says to look before trying again', async () => {
  const api = {
    get: async () => ({ receipts: [receipt], more: false }),
    post: async () => {
      throw new ApiError(0, 'unreachable', '');
    },
  } as unknown as Api;
  const store = new WaitingReceiptsStore(api, () => 'line');
  await store.toggle();
  await store.use(receipt);
  const now = store.state();
  assert.ok(now.kind === 'ready');
  assert.match(now.problem, /Look at the files on the line/);
});

test('receipts added within three days of the line come first, each group newest first', () => {
  const on = (draft: string, day: string) => ({ ...receipt, draft, addedAt: day });
  const listed = [on('later', '2026-07-20'), on('after', '2026-07-05'), on('old', '2026-06-28'), on('before', '2026-06-29')];
  assert.deepEqual(nearFirst(listed, '2026-07-02', ({ addedAt }) => addedAt).map(({ draft }) => draft), ['after', 'before', 'later', 'old']);
});

test('showing a receipt sends nothing', async () => {
  const api = { get: async () => ({ receipts: [receipt], more: false }) } as unknown as Api;
  const store = new WaitingReceiptsStore(api, () => 'line');
  await store.toggle();
  store.show(receipt);
  const now = store.state();
  assert.ok(now.kind === 'ready' && now.shown === 'd1' && !now.using);
});
