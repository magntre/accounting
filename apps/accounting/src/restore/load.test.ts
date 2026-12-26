import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportedTables } from '../reports/everything.ts';
import { loadOrder } from './load.ts';

test('every exported table has its place in the order of a restore, and only those', () => {
  assert.deepEqual([...loadOrder].sort(), [...exportedTables].sort());
});
