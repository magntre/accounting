import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Api } from '../api.ts';
import { summaryLayout } from './layout-api.ts';

const answering = (body: unknown) => ({ get: async () => body }) as unknown as Api;

test('a saved layout is read, and none is the usual page', async () => {
  const widgets = [{ id: 'profit', column: 1, hidden: true }];
  assert.deepEqual(await summaryLayout(answering({ widgets })), widgets);
  assert.equal(await summaryLayout(answering({ widgets: null })), null);
});

test('a reply that is not a layout is refused', async () => {
  for (const body of [{}, { widgets: {} }, { widgets: [{ id: 'profit', column: 3, hidden: false }] }, { widgets: [{ id: 'profit', column: 1 }] }]) {
    await assert.rejects(summaryLayout(answering(body)), { code: 'bad_answer' });
  }
});
