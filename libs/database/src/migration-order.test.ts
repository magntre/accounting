import assert from 'node:assert/strict';
import { test } from 'node:test';
import { numberedTooLow } from './migration-order.ts';

const onMain = ['apps/books/migrations/0001_a.sql', 'apps/books/migrations/0003_b.sql', 'apps/pay/migrations/0001_a.sql'];

test('a new migration is numbered above every one on main in its own folder', () => {
  const added = (path: string) => numberedTooLow(onMain, [...onMain, path]);
  assert.deepEqual(added('apps/books/migrations/0004_c.sql'), []);
  assert.deepEqual(added('apps/pay/migrations/0002_b.sql'), []);
  assert.deepEqual(added('apps/new/migrations/0001_a.sql'), []);
  assert.deepEqual(added('apps/books/migrations/0002_c.sql'), ['apps/books/migrations/0002_c.sql']);
  assert.deepEqual(added('apps/books/migrations/0003_c.sql'), ['apps/books/migrations/0003_c.sql']);
});
