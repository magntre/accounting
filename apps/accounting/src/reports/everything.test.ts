import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportSlots } from './everything.ts';

test('one export runs at a time for a tenant and two in all', () => {
  const take = exportSlots();
  const first = take('a')!;
  assert.equal(take('a'), undefined);
  assert.ok(take('b'));
  assert.equal(take('c'), undefined);
  first();
  assert.ok(take('c'));
  assert.equal(take('a'), undefined);
});
