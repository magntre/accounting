import assert from 'node:assert/strict';
import test from 'node:test';
import { loadMigrations, pendingMigrations } from './migrations.ts';

const file = (name: string) => ({ name, sql: '', sha256: 'a' });

test('migrations are numbered, each number once', () => {
  const numbers = loadMigrations().map(({ name }) => name.slice(0, 4));
  assert.equal(new Set(numbers).size, numbers.length);
});

test('a new migration may not be numbered before an applied one', () => {
  const files = [file('0001_a.sql'), file('0002_b.sql'), file('0003_c.sql')];
  assert.deepEqual(pendingMigrations(files, [files[0]]), [files[1], files[2]]);
  assert.throws(() => pendingMigrations(files, [files[0], files[2]]), /before an applied one: 0002_b.sql/);
});
