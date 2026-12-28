import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Api } from '../api.ts';
import { notNumbered, NumberStore } from './add-number-state.ts';

const failed = (status: number, code?: string) => new ApiError(status, 'refused', 'r1', code ? [{ code }] : []);

test('a number is sent trimmed, and nothing is sent without one', async () => {
  const sent: unknown[] = [];
  const store = new NumberStore({ post: async (...asked: unknown[]) => void sent.push(asked) } as unknown as Api);
  store.number.set('  ');
  assert.equal(await store.send('a b'), 'here');
  assert.equal(store.stopped(), 'Write the number on the bill.');
  store.number.set(' R2 ');
  assert.equal(await store.send('a b'), 'done');
  assert.deepEqual(sent, [['/api/purchases/bills/a%20b/number', { number: 'R2' }]]);
  assert.equal(store.stopped(), '');
});

test('a refused number says why', () => {
  assert.match(notNumbered(failed(409, 'bill_exists')), /has a bill with this number/);
  assert.match(notNumbered(failed(409, 'numbered')), /has a number already/);
  assert.match(notNumbered(failed(403)), /not allowed/);
  assert.match(notNumbered(failed(503)), /only added once/);
  assert.equal(notNumbered(failed(400)), 'The number was not added. Reference: r1');
});
